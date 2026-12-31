#!/usr/bin/env python3
"""Audios del modo «Escuchar paseando» (deutsch-walk.js).

  python generate.py --cards cards.json --key-file key.txt --models DIR --out ../../audio/aleman

cards.json = [{front, back, example}, …] (de db.deutschCards.cards, sin borradas).
La clave (64 hex) es db.deutschCards.settings.audioKey: NUNCA se sube al repositorio.
Los archivos van cifrados (AES-256-GCM) porque el repositorio es público y las
frases son material de clase. El nombre depende del texto: si una tarjeta cambia,
le corresponde otro archivo y basta con volver a ejecutar esto (solo hace los que faltan).

Voces Piper (CC0): de_DE-thorsten-high y es_ES-davefx-medium, de las releases
«tts-models» de k2-fsa/sherpa-onnx. Whisper small (release
«asr-models», carpeta sherpa-onnx-whisper-small) comprueba que se entienden. Requiere «sherpa-onnx<2» (la 2.x no trae
espeak), numpy, scipy, cryptography y ffmpeg con libmp3lame.
Formato en claro: uint32 LE con el largo de la cabecera + JSON {"v":1,"es":n,"de":n,"ex":n}
+ los tres MP3 seguidos (CBR 48 kb/s, 24 kHz, mono, sin reserva de bits ni cabecera
Xing: cada trama son 144 bytes = 24 ms, y así se pueden encadenar byte a byte).
"""
import argparse, difflib, hashlib, json, os, re, struct, subprocess
from concurrent.futures import ProcessPoolExecutor

RATE = 24000
GERMAN_HINT = re.compile(r'\b(als|weil|trotzdem|obwohl|damit|deshalb|dass|ob|denn|um … zu|wenn|zu(?= \+)|aber(?=\)))(?!\w)')


def name_for(key, card):
    raw = '\x1f'.join([key, card['front'], card['back'], card.get('example') or ''])
    return hashlib.sha256(raw.encode()).hexdigest()[:24]


def say_de(text):
    text = text.replace(' · ', ', ').replace(' / ', ', ').replace('…', ', ')
    return end(text)


def end(text):
    text = re.sub(r'\s+([,.;:!?])', r'\1', re.sub(r'\s+', ' ', text)).strip(' ,')
    text = re.sub(r',(\s*,)+', ',', text)
    return text if re.search(r'[.!?]$', text) else text + '.'


def say_es(text):
    """Lista de (idioma, texto): la pista entre paréntesis en alemán la dice la voz alemana."""
    text = re.sub(r'\s*\(\d+:\d+\)', '', text).replace('romper(se)', 'romper o romperse').replace('p. ej.', 'por ejemplo')
    out = []
    for i, part in enumerate(re.split(r'\(([^)]*)\)', text)):
        part = part.replace(' · ', ', ').replace(' / ', ', o ').replace('+', 'más').strip(' ,;')
        if not part or part in '.!?':
            continue
        if i % 2 and GERMAN_HINT.search(part):
            pos = 0
            for m in GERMAN_HINT.finditer(part):
                if part[pos:m.start()].strip(): out.append(('es', end(part[pos:m.start()])))
                out.append(('de', end(m.group(0).replace('…', ' '))))
                pos = m.end()
            if part[pos:].strip(): out.append(('es', end(part[pos:])))
        else:
            out.append(('es', end(part.replace('…', ', '))))
    return out


_tts = {}


def voice(lang, models):
    if lang not in _tts:
        import sherpa_onnx as s
        folder, model = {'de': ('vits-piper-de_DE-thorsten-high', 'de_DE-thorsten-high'),
                         'es': ('vits-piper-es_ES-davefx-medium', 'es_ES-davefx-medium')}[lang]
        p = os.path.join(models, folder)
        _tts[lang] = s.OfflineTts(s.OfflineTtsConfig(model=s.OfflineTtsModelConfig(num_threads=1, vits=s.OfflineTtsVitsModelConfig(
            model=f'{p}/{model}.onnx', tokens=f'{p}/tokens.txt', data_dir=f'{p}/espeak-ng-data'))))
    return _tts[lang]


def polish(samples, rate):
    """Recorta los silencios (sin comerse consonantes suaves), pasa a 24 kHz e iguala el volumen."""
    import numpy as np
    from math import gcd
    from scipy.signal import resample_poly
    y = np.array(samples, dtype='float64')
    loud = np.where(np.abs(y) > 0.005 * max(1e-9, np.abs(y).max()))[0]
    if not len(loud): raise RuntimeError('sin sonido')
    y = y[max(0, loud[0] - rate // 12):loud[-1] + rate // 10]
    g = gcd(RATE, rate)
    y = resample_poly(y, RATE // g, rate // g)
    voiced = y[np.abs(y) > 0.02 * np.abs(y).max()]
    return y * min(0.09 / np.sqrt((voiced ** 2).mean()), 0.95 / np.abs(y).max())


def heard(lang, y, models):
    """Lo que entiende Whisper (small) al oír el clip."""
    import glob
    import numpy as np
    import sherpa_onnx as s
    from scipy.signal import resample_poly
    if 'asr-' + lang not in _tts:
        p = glob.glob(os.path.join(models, '*whisper-small'))[0]
        _tts['asr-' + lang] = s.OfflineRecognizer.from_whisper(encoder=p + '/small-encoder.int8.onnx', decoder=p + '/small-decoder.int8.onnx',
                                                               tokens=p + '/small-tokens.txt', language=lang, num_threads=1)
    r = _tts['asr-' + lang]
    st = r.create_stream()
    st.accept_waveform(16000, np.pad(resample_poly(y, 2, 3).astype('float32'), (8000, 16000)))
    r.decode_stream(st)
    return st.result.text


def likeness(want, got):
    f = lambda t: re.sub(r'\W+', '', t.lower())
    return difflib.SequenceMatcher(None, f(want), f(got)).ratio()


# Las voces varían en cada intento y las palabras sueltas a veces salen mal
# («durch» sonaba a otra cosa): se prueban variantes, se escuchan con Whisper y se
# queda la que mejor se entiende.
TRIES = [('.', .88), ('!', .88), ('', .88), ('.', 1), ('!', .95), ('.', .8), ('!', .88), ('.', .88), ('', .95), ('!', .82)]


def best(lang, text, models):
    top = (-1, None, '')
    for tail, speed in TRIES:
        t = text[:-1] + tail if text.endswith('.') else text
        g = voice(lang, models).generate(t, speed=speed)
        y = polish(g.samples, g.sample_rate)
        if len(text) > 25: return 1, y, text  # las frases salen bien a la primera
        got = heard(lang, y, models)
        q = likeness(text, got)
        if q > top[0]: top = (q, y, got)
        if q > 0.97: break
    return top


def synth(segments, models, log):
    import numpy as np
    parts = []
    for lang, text in segments:
        q, y, got = best(lang, text, models)
        if q < 0.9: log.append([round(q, 2), lang, text, got])
        if parts: parts.append(np.zeros(int(RATE * 0.12)))
        parts.append(y)
    return np.concatenate(parts)


def mp3(samples):
    import numpy as np
    pcm = (samples * 32767).astype('<i2').tobytes()
    out = subprocess.run(['ffmpeg', '-v', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '48k',
                          '-reservoir', '0', '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', '-'], input=pcm, stdout=subprocess.PIPE, check=True).stdout
    assert out[:2] == b'\xff\xf3' and len(out) % 144 == 0, 'MP3 inesperado'
    return out


def make(job):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    card, key, models, path = job
    log = []
    clips = [mp3(synth(say_es(card['front']), models, log)), mp3(synth([('de', say_de(card['back']))], models, log)),
             mp3(synth([('de', say_de(card['example']))], models, log)) if card.get('example') else b'']
    head = json.dumps(dict(v=1, es=len(clips[0]), de=len(clips[1]), ex=len(clips[2]))).encode()
    iv = os.urandom(12)
    with open(path + '.tmp', 'wb') as f:
        f.write(iv + AESGCM(bytes.fromhex(key)).encrypt(iv, struct.pack('<I', len(head)) + head + b''.join(clips), None))
    os.replace(path + '.tmp', path)
    for x in log: print(json.dumps(x, ensure_ascii=False), flush=True)  # dudosas: conviene oírlas


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    for a in ('cards', 'key-file', 'models', 'out'): ap.add_argument('--' + a, required=True)
    ap.add_argument('--limit', type=int, default=0)
    a = ap.parse_args()
    key = open(a.key_file).read().strip()
    cards = json.load(open(a.cards))
    os.makedirs(a.out, exist_ok=True)
    names = {name_for(key, c): c for c in cards}
    todo = [(c, key, a.models, os.path.join(a.out, n + '.bin')) for n, c in names.items() if not os.path.exists(os.path.join(a.out, n + '.bin'))]
    if a.limit: todo = todo[:a.limit]
    with ProcessPoolExecutor(os.cpu_count()) as ex: list(ex.map(make, todo, chunksize=4))
    # Lo que ya no corresponde a ninguna tarjeta se quita; index.json dice qué hay.
    for f in os.listdir(a.out):
        if f.endswith('.bin') and f[:-4] not in names: os.remove(os.path.join(a.out, f))
    have = sorted(f[:-4] for f in os.listdir(a.out) if f.endswith('.bin'))
    json.dump({'v': 1, 'files': have}, open(os.path.join(a.out, 'index.json'), 'w'))
    print(len(todo), 'nuevos;', len(have), 'en total')
