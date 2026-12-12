# AI App Map — Piano Practice PWA

**Estado:** CANÓNICO · actualizado 2026-11-10 · caché runtime v534

Este es el **primer archivo que debe leer una IA** antes de investigar el repositorio. Su objetivo es evitar reabrir `app.js`, `styles.css` y decenas de módulos para reconstruir la arquitectura desde cero.

Regla de confianza: este mapa es navegación, no sustituto del código. Si una afirmación concreta entra en conflicto con el código actual, manda el código. Cuando un cambio modifica responsabilidades, flujo de datos, una función pública importante o una feature visible, actualiza este mapa en el mismo cambio.

---

## 1. Arquitectura en 30 segundos

- PWA de práctica pianística, **vanilla JS + CSS**, sin framework ni build de frontend.
- `index.html` contiene el shell DOM, navegación y carga del núcleo.
- `app.js` es el núcleo histórico grande (~1,2 MB). **Nunca leerlo entero**: buscar símbolo/ID exacto y abrir solo el rango necesario.
- `styles.css` es también histórico/grande. Para features nuevas, comprobar primero sus CSS modulares.
- `piano-rooms.js`, pese al nombre, funciona actualmente como **loader general de addons** posteriores a `app.js`.
- `data-core.js`, `sync-core.js`, `readiness-core.js` y módulos de resiliencia concentran lógica reutilizable y de sincronización.
- Supabase persiste principalmente el documento JSON de usuario; localStorage mantiene una copia local de trabajo.
- La app se sirve desde GitHub Pages y usa `sw.js` para PWA/offline/actualizaciones.
- Tests: Vitest (`tests/unit`) + Playwright (`tests/e2e`, `tests/visual`).

### Carga base visible en `index.html`

Orden aproximado relevante:

1. `timer-core.js`
2. `data-core.js`
3. `sync-core.js`
4. `document-sync-core.js`, `event-sync-core.js`, `task-sync-bootstrap.js` (antes del primer guardado)
5. `readiness-core.js`
6. `push-client.js`
7. `app.js`
8. `study-session-ux.js`
9. `crono-resume-layout.js`
10. `piano-rooms.js` → carga numerosos addons
11. `reservation-dashboard.js`
12. `google-calendar.js`
13. `timer-objectives.js`
14. `metronome.js`

`mystery-house.js` y `planning-enhancements-v3-fix.js` ya no se cargan ni se precachean.

Para saber la carga exacta de una versión, mirar **`index.html` + `piano-rooms.js` + `sw.js`**.

Navegación táctil horizontal: `app.js` (`viewSwipe*`, `initViewSwipeNavigation`) conserva el DOM vivo y su padre durante todo el gesto. Las cuatro vistas del carrusel tienen un contenedor estable `.view-page` (`display: contents` en reposo); solo durante el movimiento pasa a `.view-swipe-page`, de tamaño viewport, y recibe la transformación. No transformar/contener pintura en la propia vista: sus controles `position: fixed` deben conservar el viewport definitivo. Cabecera/nav son clones sin IDs; `updateHeaderNextEvent` y `viewSwipeHeaderDate` comparten su contenido con la cabecera real y los selectores CSS incluyen los equivalentes del clon manteniendo especificidad. `data-swipe-preview` aplica a Hoy el contexto final de iPad. `swipePrepared` reutiliza los nodos y el calendario del cronómetro preparado; el fin de la animación activa/limpia en el mismo fotograma, sin dos RAF de espera ni otra entrada de `.crono-stage`. El timeout sigue el inicio real de la animación; una distancia restante corta tiene duración corta. Cancelar restaura modo (Semana/Historial), clases y scroll original. Estilos: bloque `view-swipe` de `styles.css`, `ipad-today.css` y estilos compartidos de cabecera. Regresiones: `view-swipe-continuity.spec.js`, `view-swipe-ipad.spec.js`, `ipad-v2.spec.js`. Detalles: [`docs/SWIPE_CONTINUITY_V512_2026-10-17.md`](../docs/SWIPE_CONTINUITY_V512_2026-10-17.md).

La navegación por pulsación usa `addRipple()` (`span.ripple`); los selectores de etiquetas de la barra en `styles.css` y `desktop-redesign.css` deben excluir ese efecto para mantenerlo fuera del flujo. Regresión durante toda la pulsación: `tests/e2e/navigation-feedback.spec.js`.

---

## 2. Datos y persistencia

### Documento principal

- localStorage principal: `alberto_piano_v2`.
- objeto global histórico habitual: `db`.
- Supabase: el estado principal vive en `user_data.data` (JSON), con revisión local/remota y timestamps.
- Campos relevantes actuales incluyen, entre otros: `obras`, `eventos`, `cronoTasks`, sesiones/plantas de estudio, ajustes del Profesor y metadatos de revisión.

### Rendimiento y proyecciones (v511)

- `app.js`: el guardado por secciones compara contenido semántico si solo cambió el orden JSONB; envolver la sección al usar `sameContent` preserva todos sus relojes anidados. Una tarea normal no invalida `_studyDataVersion` ni las vistas vecinas. `saveDataSoon` espera 900 ms de quietud real; se vacía antes de sincronizar y al ocultar/cerrar.
- `habitStoredChallenges` y `habitNormalize` producen vistas reconciliadas sin modificar el documento almacenado. Los comandos explícitos escriben mediante `habitPersistChallenges`; nunca borrar logs antiguos al renderizar. `habit-trophies` y `habit-maintenance` ignoran igualmente una finalización anterior al inicio del ciclo.
- `daily-study-minutes.js`: `evidenceLookup(records)` conserva el primer match histórico por identidad/pasaje/fecha; se construye una vez por proyección y también lo usa `PianoRewards.studyState`. No cambia deduplicación ni factores/minutos.
- `cachedPianoStudyState` y `cachedPianoWalletSnapshot` comparten cálculos entre cronómetro, `mobile-v2` y `effort-incentives-ui`. `pianoRewardTaskStamp` incluye los campos económicos de urgentísimas terminadas, de modo que corregir su fecha invalida premios aunque no cambie su cantidad.
- `persistManualStudyHistory` recibe el tipo resuelto por `manual-study-activity`, crea planta y espejo completos antes de un único `saveData`. `cronoFinish` incorpora la evidencia de política económica antes del guardado canónico de `finishStudyBlock`. `refreshAfterManualStudy` se suma al refresco agrupado.
- SQL: `20261017184302_optimize_partial_document_sync.sql` optimiza `document_merge`, `document_prune` y el filtrado final de tombstones reutilizando subárboles intactos. Conserva triggers, copias de seguridad, permisos y resultado JSON. Registro remoto de esta migración: `20261017185736`.
- Evidencia, límites y guía para otra IA: [`docs/PERFORMANCE_V511_2026-10-17.md`](../docs/PERFORMANCE_V511_2026-10-17.md). Benchmarks aislados: `scripts/measure-interactions.mjs` y `scripts/measure-document-sync.mjs`; nunca ejecutar escrituras de prueba contra producción.

### Regla crítica de sincronización

**Nunca reemplazar a ciegas una copia completa de datos de un dispositivo por otra solo por haber abierto más tarde el dispositivo.**

Capas actuales:

- `data-core.js`: helpers/fusión de datos de estudio.
- `document-sync-core.js`: merge conservador de propiedades desconocidas, relojes `_fieldClock`, bajas `_deletedChildren` y tombstones de tareas/eventos. Ausencia de una propiedad no significa borrado; una limpieza explícita usa `null`/`[]`. `track()` marca cambios comparando con la última copia guardada; `assign()` conserva las referencias de los editores abiertos. `merge()` se reserva para copias locales del mismo dispositivo. `mergeRemote(servidor, cliente)` conserva cada escalar existente del servidor salvo que el cliente aporte un `_fieldClock` de ese campo estrictamente posterior (o explícito si el servidor carece de él). Ni `_localRevision`, ni `_savedAt`, ni `updatedAt` justifican ediciones remotas. Nuevos campos, propiedades anidadas y registros siguen fusionándose; el orden remoto conserva primero los registros del servidor. `sameContent()` ignora solo revisión/fecha de transporte en la raíz, no evidencia ni campos desconocidos.
- `sync-core.js`: metadatos de revisión, mezcla de historial y estructura/repertorio.
- `local-save-resilience.js`: copia principal localStorage y rescate completo serializado en IndexedDB; `flush()` espera a la escritura efectiva. `persistSnapshot()` sirve también a descargas y confirmaciones de Supabase cuando el historial supera la cuota de localStorage. El guardado común recuerda la base de relojes incluso al rescatar en IndexedDB y escribe los metadatos pendientes inmediatamente si caben. La recuperación fusiona incluso revisiones menores que pueden contener cambios independientes. Hasta recuperar la copia al arrancar, cada rescate encolado fusiona primero el IndexedDB existente (lectura estricta: un error no equivale a copia vacía), para que los guardados de arranque no lo sustituyan por el localStorage antiguo. Después de recuperar, el guardado no añade esa lectura/fusión. Único punto de carga: `crono-resume-layout.js`, ID `localSaveResilienceScript`; no cargar de nuevo desde `piano-rooms.js`.
- `instant-sync-resilience.js`: subida inmediata y descarga al abrir/volver (pageshow, focus, visibilidad), recuperar conexión y cada 30 segundos mientras está visible y conectado. `requestCloudRefresh()` agrupa eventos, consulta solo `updated_at` si la última copia ya está confirmada, si hay cambios pendientes prioriza el escritor CAS común (que ya lee/fusiona la nube y guarda la respuesta), evitando una descarga/copia local redundante antes de subir; si está limpio descarga/fusiona los cambios remotos. El indicador conserva pendientes/errores visibles y permite comprobar o conectar la cuenta al pulsarlo; no anuncia sincronización si falla la descarga ni reintenta sin cuenta.
- `crono-save-resilience.js`: protección específica del cronómetro/sesiones.
- `study-edit.js` (`window.StudyEdit`, v505): eliminar estudio de verdad. Un tramo quitado deja lápida en `db._deletedChildren.sessionPlants|forestPlants[identity]` (sin ella la fusión lo devuelve: hay plantas sin id y `track()` solo crea lápidas en listas donde todos tienen id); su item manual se quita con lápida en `sesion._deletedChildren.items`; la tarjeta del crono se queda con los minutos que le quedan o `deletedAt`. `repairManualMirrors` neutraliza (`mirrorOf`) las copias `restored_…` de registros manuales que contaban dos veces. UI: «Eliminar esta sesión» en el editor de `#modalSesionesDetalle` (`deleteTimedStudy`) y `deleteEditExistingItem`.
- `task-sync-bootstrap.js`: captura temprana del estado de tareas antes de reconciliar.
- `task-sync-resilience.js`: merge **por tarea**, timestamps, tombstones y rescates locales; evita que una lista vieja resucite tareas o borre tareas nuevas.
- `persistence-guard.js`: archivo legado **no cargado**. Las rutas activas usan `local-save-resilience.js` y `update-safety.js`; no reintroducir otro escritor.
- `update-safety.js`: exige una copia durable completa (localStorage o IndexedDB), guarda memoria solo cuando difiere semánticamente del disco e intenta sincronizar. Una nube pendiente no bloquea la corrección: conserva los metadatos pendientes. Verifica de nuevo copia y contenido tras los `await`; no promueve con cronómetro o píldora Hecho activos. Así una comprobación limpia no incrementa la revisión ni fuerza otra subida completa. La copia adicional previa a actualizar tiene plazos de 1500 ms de apertura/escritura, aborta una transacción expirada y cierra conexiones tardías; solo es opcional después de verificar la copia principal. Un rescate IndexedDB ya actual evita otra escritura completa. La memoria se vuelve a comparar tras la lectura asíncrona durable. El aviso se adapta al viewport visual y se mantiene sobre navegación/teclado. `checkForUpdate()` solo consulta el registro del SW y espera a la instalación; no guarda, sincroniza ni activa. Una descarga fallida/agotada se informa como error, no como ausencia de actualización.

`app.js`: `_prepareLocalDocument` reconcilia memoria/disco antes de guardar; `_mergeStudyHistory` combina el merge de dominio con `DocumentSyncCore`. **Un único escritor de `user_data`: `syncToCloud`** lee la fila y hace update condicional por `updated_at` (CAS), con relectura y merge si hay conflicto. Los addons de tareas/cronómetro llaman al guardado común; no hacen upserts completos independientes. La descarga, cada intento CAS y la aceptación de su respuesta usan `mergeRemote(servidor, cliente)`, igual que `document_merge(OLD, NEW)` en SQL. Los cambios locales explícitos durante la petición siguen pendientes.

Desde v413, IndexedDB limita a 10 s cada apertura/lectura/escritura del rescate. Una apertura tardía se cierra sin escribir; una escritura agotada aborta la transacción real antes de liberar la cola, conservando dirty. `lastErrorCode()` permite mostrar `IDB_OPEN_TIMEOUT`/`IDB_WRITE_TIMEOUT` y no confundirlo con un fallo de red.

Desde v416, `document-sync-core.js` identifica registros anónimos por contenido con claves ordenadas recursivamente: el orden que devuelve JSONB no crea registros nuevos ni deja una confirmación pendiente. Los duplicados con ID del lado remoto se fusionan conservando campos, igual que SQL. La migración `20260919142631_preserve_sync_acknowledgement_fields.sql` hace que las guardas antiguas de bloques/historial/movimientos utilicen `document_merge`: sus anteriores ganadores por registro completo descartaban notas y `_fieldClock` después de la fusión principal, provocando `CLOUD_CONFIRMATION_MISSING`. Se mantienen todos los triggers, backups, bajas explícitas y la protección de minutos Forest. No eliminar la comprobación de confirmación para ocultar diferencias. Ver `docs/SYNC_CONFIRMATION_2026-09-19.md`.

Desde v431, el mismo escritor CAS envía `DocumentSyncCore.uploadDelta(remoto,fusionado)` al actualizar una fila existente: solo campos/records distintos, con identidad completa de cada registro y sus relojes/bajas. El trigger `document_merge(OLD,NEW)` ya admite esta representación parcial; no usar un servidor simulado que reemplace el documento por el delta. Una fila nueva aún se inserta completa y la confirmación siempre verifica el documento completo. Si la lectura confirma todo el contenido, no se hace UPDATE (también recupera respuestas perdidas). Al preparar la subida se fusionan memoria/disco sin normalizadores que inventen campos vacíos. Ver `docs/SYNC_INCREMENTAL_2026-09-22.md`.

La recuperación de IndexedDB conserva las marcas de edición del historial: captura cambios reales en memoria antes de fusionar y recuerda el documento recuperado como base antes de guardar. Restaurar una copia no equivale a editar todos sus registros. El cronómetro premium conserva su código v430 y comparte `cronoRunningPremiumScript` entre la carga estática y el loader para inicializarse una sola vez.

Desde v432, `uploadBatch()` divide ese delta en lotes de hasta 128 registros y aproximadamente 192 kB de valores (un registro indivisible mayor se admite completo). Prioriza `sessionPlants`, conserva identidades completas y solo adelanta relojes de campos incluidos o sin valor pendiente. Cada respuesta confirma el lote esperado; la copia local completa y dirty se conservan hasta confirmar todos los lotes. Una respuesta perdida se recupera mediante la misma lectura/CAS. `cloudRetryDelay()` centraliza el enfriamiento tras fallos: 57014 empieza en 30 s y aumenta hasta 5 min; eventos de foco, guardados y sondeos no lo saltan. «Re-sincronizar» permite un intento explícito. `instant-sync-resilience.js` no repite inmediatamente un intento fallido por peticiones agrupadas y comparte su temporizador de reintento. La migración `20260922175710_optimize_sync_object_assembly.sql` ensambla los objetos JSON una sola vez y extrae relojes una vez por objeto, sin cambiar permisos, triggers, reglas de fusión ni tiempos máximos del servidor. Ver `docs/SYNC_BATCHES_2026-09-22.md`.

Desde v412, el SDK Supabase 2.116.0 está fijado en `supabase-sdk-v2-116-0.js`, servido localmente y precacheado; licencia MIT en `supabase-sdk-LICENSE.txt`. Sustituye el CDN flotante `@2`, evitando depender de su red/caché o de una versión antigua del SDK para iniciar/renovar sesión. Se conserva un solo cliente, su storageKey y validación/RLS. Ajustes limita sus comprobaciones y distingue fallos de verificación de una sesión realmente ausente; sus lecturas no cambian la fase de una sincronización en curso. `real-sdk-cloud-sync.spec.js` prueba el SDK auténtico con sesiones expiradas, un 503 de autenticación y un bloqueo legado, intercambiando las 6 h 6 min entre contextos independientes. La prueba offline exige que el SDK siga disponible.

Desde v411, `_cloudAuthUser()` limita la validación de cuenta a 20 segundos; una respuesta tardía no puede lanzar subidas. `_cloudQuery()` cancela por AbortSignal las peticiones bloqueadas, también si el SDK espera antes de llegar a fetch. Ajustes muestra `syncDiagnosticInfo` con la fase real y el código de fallo (sin tokens ni datos personales); `alberto_cloud_stage_v1` conserva el último diagnóstico local. Una respuesta de subida que aún omite contenido conserva dirty y falla con `CLOUD_CONFIRMATION_MISSING`. IndexedDB rechaza transacciones abortadas para no dejar `flush()`/confirmaciones colgadas.

`loadFromCloud` y `syncToCloud` comparten una cola de operaciones de red/persistencia; los trabajos y respuestas de una sesión cerrada se descartan por época de auth. `cloudFetch` impide caché HTTP y respeta cancelaciones del cliente. Desde v431 las peticiones del historial y `_cloudQuery` tienen 60 segundos de margen para respuestas grandes; auth y el resto conservan 20 segundos. El agotamiento aborta la petición real y conserva dirty. Una descarga aceptada refresca horas, hábitos y taxímetro visibles.

`loadFromCloud` usa `maybeSingle`: un error no equivale a una cuenta vacía. Fusiona nube, memoria y disco; si no falta contenido en remoto reconoce la sincronización sin incrementar revisión ni encolar upload. La ausencia de fila fuerza dirty/primer upload de la base local aunque los metadatos se hayan perdido o indiquen clean.

`_installAuthSync` se instala antes de consultar la sesión inicial, también cuando ya existe cuenta. Su callback de auth es síncrono y difiere la carga con `setTimeout`: llamar al cliente Supabase dentro del callback bloquea su cerrojo de auth. Escucha inicio, renovación y cierre sin borrar datos locales. Descarga y confirmación esperan copia durable mediante `_persistCloudDocument` y revisan de nuevo los metadatos tras el `await` para conservar ediciones concurrentes pendientes.

Migraciones Supabase importantes para este tema:

- `202609010002_protect_study_structure_sync.sql`
- `202609010003_harden_study_movement_recency_merge.sql`
- `202609020002_preserve_planning_events.sql`
- `202609030003_task_sync_revision_guard.sql`
- `202609040004_reduce_user_data_sync_contention.sql`
- `20260904123621_conservative_document_sync.sql`: merge JSON recursivo, timestamp/revisión monotónicos y aplicación final de tombstones tras las guardas históricas. Aplicada en producción el 2026-09-04 con autorización explícita, backup previo y comprobación de cero cambios en `user_data`. Registro: `docs/DEPLOY_V344_2026-09-04.md`.
- `20260918202404_optimize_document_record_merge.sql`: conserva la semántica de `document_merge`, pero agrupa registros por identidad y agrega el resultado una vez, evitando reconstruir un índice JSON creciente por cada registro. Aplicada en Supabase el 2026-09-18 sin modificar `user_data`; el caso real de 3,18 MB pasó de 7,83 s a 1,73 s (fusión), y fusión más protección de bloques/bajas midió 4,19 s frente al timeout de cuenta de 8 s. Los casos PostgreSQL prueban relojes, campos desconocidos, duplicados, bajas, CAS e historial grande. El frontend incorpora diagnósticos en v411; una copia pendiente del iPad todavía debe subir para que otro dispositivo reciba esas sesiones.
- `20260918205809_optimize_document_tombstone_pruning.sql`: aplica las mismas bajas con agregación del objeto y omite reconstruir subárboles sin `_deletedChildren`. Instalación sin cambios en datos/permisos/triggers. El SELECT sobre la copia real pasó de 2.661 ms a 154 ms; fusión más bajas midió 1.801 ms. Pruebas PostgreSQL comparan con la función previa, incluidas bajas anidadas y campos desconocidos.

Desde el 02-10-2026 (`20261002180000_index_study_reference_checks.sql`), `protect_study_works()` construye UNA vez por guardado un índice (`study_reference_index`: movimientos y obras usados en el documento antiguo o el nuevo, minutos Forest por obra) en vez de recorrer todo el historial por cada movimiento/obra que falta. Mismas reglas; equivalencia probada contra la versión anterior en `tests/unit/study-guard-postgres.test.js`. Era la causa del 57014 «Subiendo un lote del historial» en el iPad (de >10 min a 0,4 s). **Nunca lanzar consultas pesadas sobre `user_data` desde la consola de mantenimiento sin `set statement_timeout`**: el 02-10-2026 una medición sin límite dejó la base sin responder ~10 min.

**Copia y comprobación** (v482): Ajustes → «Recuperar datos de este dispositivo». «Descargar copia completa» (`device-recovery.js`) incluye ahora `memory` (lo que la app tiene en memoria) además de localStorage e IndexedDB, y también se envía en «Enviar para revisión». «Comprobar una copia…» (`copy-check.js`) acepta esa copia, el «JSON completo» de Exportar para IA (`rawData`) y copias antiguas (`data`), lista cada registro que está en la copia y falta en la app (con `DocumentSyncCore.identity`) y «Recuperar lo seleccionado» solo AÑADE: no resucita bajas (`_deletedChildren`, tombstones de raíz) ni registros sin id propio (se muestran para revisar a mano).

**Revisiones:** una revisión vieja no debe sobrescribir una más nueva. Si se cambia sincronización, revisar cliente **y** guardas SQL.

---

## 3. Repertorio, movimientos, solidez y readiness

### UI / biblioteca

- `obra-premium.js` / `obra-premium-polish.js`: tarjetas/detalle premium de obra.
- `obras-redesign.js` / `obras-redesign-polish.js`: rediseño de biblioteca.
- `obras-unified-library.js`: presentación unificada actual.
- `historical-repertoire.js`: repertorio/historial antiguo y compatibilidad.
- `work-catalog.js`: catálogo/autocompletado principal de repertorio pianístico solista.
- `work-structure-catalog.js`: estructura y movimientos conocidos del repertorio ya curado.
- `ensemble-repertoire-catalog.js`: catálogo curado adicional de cámara con piano y reducciones pianísticas de conciertos solistas. Se muestra como sección separada **Cámara y acompañamientos** dentro de «Añadir obra»; sus entradas son sugerencias disponibles y nunca se añaden solas al repertorio activo. Cada entrada conserva instrumentación y movimientos.
- Al cargar v373, `ensemble-repertoire-catalog.js` audita de forma conservadora las obras activas: si `WorkStructureCatalog` o el catálogo adicional reconocen una obra con `movimientos` vacío, completa su estructura y persiste el cambio. También puede sustituir nombres puramente genéricos cuando el número de movimientos ya coincide. **Nunca reemplaza una estructura personalizada no vacía cuyo número de movimientos difiere del catálogo.** Para entradas reconocidas añade `repertoireCategory` e `instrumentation` solo cuando faltan; jamás pisa una categoría o instrumentación elegida por el usuario. Ejemplos cubiertos: Prokófiev Sonata n.º 7 Op.83 → 3 movimientos; una entrada Bach «Preludio y fuga» del WTC → Preludio + Fuga.

### Dificultad

- `work-difficulty-model.js`: modelo de dificultad y `installReadiness`, ajuste compartido por UI/Worker. El loader lo instala tras los modelos de píldora/recuperación y los valores guardados; no depende de que se abra la ficha.
- `work-difficulty-stored-priority.js`: prioridad de valores guardados frente a inferidos.
- `work-difficulty-integration.js`: integración con la UI/datos existentes.

### Solidez / preparación

- `solidity-model.js`: modelo de solidez.
- `solidity-history-editor.js`: edición del historial de solidez.
- `readiness-core.js`: estimaciones de preparación/recuperación. `withContext(db,compute)` comparte índices y timelines solo durante una operación síncrona (obra + movimiento); restaura el contexto en `finally`. Cada cálculo independiente crea entradas nuevas para no reutilizar un historial mutable obsoleto.
- `readiness-pill-model.js`: modelo de la píldora de estado/preparación.
- `readiness-recovery-context.js`: contexto histórico y recuperación; al cargarse refresca `cronoRenderReadinessEstimate`, igual que el modelo de píldora.
- `pase-liquid-direct-touch.js`: interacción táctil premium de la píldora/slider; contiene fix de Safari/iPad para no recalcular el valor en `pointerup`.

### Semántica musical importante

- **Cada movimiento es una unidad independiente** para planificación.
- Horas históricas de una obra = familiaridad y posible recuperación más rápida; **no prueban solidez actual** de cada movimiento.
- No repartir horas históricas no asignadas artificialmente entre movimientos.
- Cámara: al estudiar solo, la medición representa principalmente **la propia parte**; coordinación de conjunto añade evidencia cuando existe ensayo real, especialmente en preparación alta/final.
- Concierto con orquesta: misma lógica; la parte pianística es la base y la capa orquestal/director se valida cuando hay evidencia real.
- Repertorio recuperado: el pico histórico no infla la medición actual; sirve para estimar coste de recuperación.

---

## 4. Cronómetro, Hoy, pases, pasajes y tareas

### Hoy / resumen principal

- `#view-session` abre siempre en **Hoy** y ya no muestra el selector `Hoy / Semana / Historial`. **Plan semanal** y **Estadísticas** siguen intactos como vistas de consulta desde `Ajustes → Datos y herramientas → Plan y archivo de estudio`; tocar de nuevo la navegación Hoy restablece la portada.
- La portada predeterminada de **Hoy** se monta en `#mv2Hoy` desde `mobile-v2.js/css`. En escritorio (`html.mv2-desk`), `paintDesk` actualiza solo los bloques cuyo contenido cambia. El resumen reutiliza los minutos y la proyección que devuelve `renderSessionResumen` de `app.js`. Alemán y la línea de reservas acompañan al resumen. El panel completo de Aulas tiene su propia pantalla. El diseño clásico conserva el resumen detallado de `session-home.css`.
- El inicio de escritorio usa `desktop-launch` y los estilos críticos de `index.html`. La salida se coordina en `initApp` de `app.js`. La barra, el inicio y la PWA comparten `icon.svg` y sus variantes PNG.
- `Tiempo neto` es el total equivalente tras aplicar los multiplicadores de actividad y es la métrica principal para rachas, dinero y logros. El registro rápido queda plegado y el diario permanece accesible. `manual-study-activity.js/css` añade al registro espontáneo/manual el mismo selector de actividad del cronómetro (Estudio ×1, Mental ×1, Clase ×0,5, Cámara ×0,5); etiqueta tanto el espejo manual como la planta canónica antes del guardado y fuerza la ruta local durable/sync para que el tipo no se pierda. Así 40 min de Cámara conservan 40 min reales y aportan 20 min netos. `chamber-factor-migration.js` normaliza además cualquier registro histórico/local `activityType:'chamber'` a `activityFactor:0.5`; los cálculos de tiempo y recompensa fuerzan ×0,5 incluso si una copia antigua conserva todavía el antiguo ×1/3. Sus estilos comunes están en `session-home.css`. En iPad, `ipad-today.css/js` compone el resumen, acceso al cronómetro, Aulas y accesos a Semana/Historial/Deutsch/Registro. Conserva el plan diario y los controles del monitor en desplegables, moviendo sus contenedores existentes sin duplicar IDs ni persistencia; no modifica el cronómetro. La portada no incorpora focos pendientes.
- La proyección usa el modelo existente de `app.js`; la hora de fin no es una meta inventada por la UI. Las correcciones de hora de comienzo y disponibilidad siguen activas en `Ajustes → Datos y herramientas → Proyección del día`.
- **Historial** contiene estadísticas, sesiones registradas y la tarjeta de actividad digital. `study-time-breakdown.js/css` añade un resumen secundario Neto/Real/% neto para hoy, 7 días y 30 días: `Neto` suma minutos equivalentes; `Real` suma `rawMins` físicos de los mismos bloques canónicos, sin afectar rachas ni recompensas. Las agregaciones estadísticas se calculan de forma perezosa al abrir esta pestaña.
- La antigua gráfica de estado diario ya no tiene DOM ni llamadas de render. Los datos de estado/sueño/concentración se conservan porque siguen alimentando Profesor, exportaciones y sincronización.
- Auditoría y candidatos de código dormido: `docs/AUDITORIA_SESIONES_AJUSTES_2026-09-09.md`.

- El dashboard de reservas consulta de nuevo al volver al primer plano o recuperar red. Conserva la última lectura ante errores y distingue falta de sesión, error de conexión y monitor sin señal reciente. El monitor externo publica después de completar su arranque seguro en Telegram y realizar la primera lectura de Asimut; abrir el lanzador por sí solo no garantiza esa lectura.

### Cronómetro / sesión

- **Hábitos**: acceso de un toque desde la cabecera de Hoy (`mobile-v2.js`) y la barra del escritorio. `habits-page.js/css` ofrece selector de todos los hábitos, alta siempre disponible y acciones manuales de eliminar o empezar de cero, incluidos terminados. Se admiten varios hábitos activos; `habitPersistChallenges` conserva todos y el cronómetro mantiene su principal y un reabierto. Eliminar marca `deleted` en el registro y sus reaperturas mediante el guardado común, conservando campos desconocidos. Empezar de cero prepara un alta con la misma regla, y solo al guardar y confirmar sustituye el anterior por otro ID, con fechas y registros nuevos; no arrastra logs ni premios. Ambas acciones avisan de la retirada del historial, trofeo y premios asociados; nunca son automáticas.

- Núcleo histórico de UI y funciones: buscar en `app.js` por `cronoStart`, `cronoFinish`, `renderCronoTasks`, IDs `#view-cronometro`, etc.
- `timer-core.js`: helpers de temporización.
- `timer-objectives.js`: pestaña **Hábitos** vinculada al timer. El nombre del hábito activo abre su ficha; el modal amplio permite definir descripción, motivación, regla de éxito y celebración. Los hábitos terminados se abren en lectura desde la vitrina con sus reglas y fechas intactas.
- **Cronómetro → Vitrina de hábitos**: `habit-trophies.js/css` proyecta `db.habitChallenges` como trofeos, con fechas de inicio/fin, resultado, filtros y detalles. `createRewardPolicy()` fija `habit.effortReward` solo al crear un ciclo con ≥21 días, criterio explícito y fecha desde hoy. Desde el 20-09-2026 el calendario del reto no se reinicia por una caída y el premio económico queda graduado al cierre: 0 caídas = 3 puntos, 1 = 1,5, 2 = 0,75 y 3 o más = 0; la racha perfecta sí se rompe. Los ciclos terminados antes de la transición conservan la regla anterior de todo-o-nada. Hacer necesita `done` diario y evitar considera éxito la ausencia de `failed`. Duración, tipo, inicio y criterio quedan fijados para ese ciclo; los hábitos anteriores conservan trofeos sin créditos retroactivos. Las insignias antiguas siguen siendo colección visual, no dinero.
- `effort-incentives-ui.js/css`: modal **Rachas y logros de estudio**, accesible desde la vitrina y los **Objetivos de compra**. Explica horas reales/equivalentes, tablas de bonus, progreso mensual, premio del hábito y premios abonados. Diseño específico para iPad horizontal/vertical; usa apertura/cierre comunes y no escribe créditos.
- Avisos de premios (`effort-incentives-ui.js`, v513): `db.rewardNoticeSeen` es un mapa de IDs reconocidos y fecha ISO, guardado por `saveDataSoon` y el escritor común (incluido rescate IndexedDB), fusionado por el protocolo existente. No es dinero. Arranque/primera hidratación reconocen historial en silencio; solo novedades del día local pueden anunciarse. La caché `study_secret_bonus_seen_v1` se conserva y relee entre pestañas. `rewardNoticeSeen` no invalida `_studyDataVersion`, pero sí se persiste. Regresiones: `reward-notices.test.js` y `reward-notices.spec.js`; detalles y límites en [`docs/BUGFIXES_V513_2026-10-18.md`](../docs/BUGFIXES_V513_2026-10-18.md).
- `piano-rewards.js`: taxímetro bajo Destellos y gestor de objetivos económicos simultáneos montado en `#germanSharedGoal`. `studyState(db)` proyecta el historial canónico deduplicado de `daily-study-minutes.js` por bloques (`studyBlocks`) sobre la evidencia de objetivos/políticas/tipos de `db.pianoRewards.sessions`: incluye estudio manual, Forest y correcciones/borrados sin guardar créditos adicionales. Empieza en el día del primer objetivo económico y conserva atribución/políticas históricas. Las políticas históricas v4/v5 conservan sus cálculos; desde el día local 2026-09-19, la política v6 usa la curva equilibrada de 0,25–3,60 puntos a 1–7 h y limita el multiplicador conjunto de las rachas de 4/5 h a 1,50. Genera puntos comunes proyectados por el precio de cada objetivo. `db.germanStudy.effortWallet` conserva fecha de migración, objetivos previos/costes iniciales, objetivo mostrado y canjes. `ensureEffortWallet()` recupera objetivos que llegaron tras inicializar una cartera vacía solo si estaban abiertos en su fecha de creación; no incluye objetivos posteriores ni los ya cerrados. La recuperación se guarda por `saveData()`, es idempotente y conserva costes/canjes. `bonusRows()` proyecta premios compartidos, sin guardarlos como segundos créditos: el logro histórico de 5 puntos se conserva para meses alcanzados antes de la transición; los días futuros permiten premios mensuales repetibles de 10/25/30 puntos totales por 20 días de ≥4/5/6 h, pagando diferencias de 10/15/5, además del premio graduado de hábito acordado y completado (3 / 1,5 / 0,75 / 0 según caídas). IDs deterministas y exclusión de ciclos superpuestos evitan duplicados offline; corregir la evidencia recalcula esos puntos. Las rachas de 4/5 h conservan sus multiplicadores históricos: descansos congelan, 4–5 h congela excelencia, un día cerrado <4 h reinicia; un día actual incompleto se muestra pendiente. Cada compra resta puntos comunes una sola vez; editar horas recalcula el saldo. Estudio normal y estudio mental equivalen al 100 %, clase de piano y cámara al 50 %; los minutos físicos se conservan sin modificar. Desde el 20-09-2026, el estudio mental recibe además un bonus económico separado del +10 % sobre la recompensa generada por sus primeros 45 minutos reales de cada día. Ese bonus no añade tiempo neto, no cambia rachas y se proyecta como fila compartida determinista `bonus:mental:YYYY-MM-DD`. Descansos y fallidas no cobran. El taxímetro de piano muestra `PIANO HOY` en euros y céntimos (dos decimales) y separa `OBJETIVO TOTAL`, que conserva el saldo compartido de piano + alemán. Los multiplicadores de racha de 4/5 h se siguen calculando internamente y repercuten en la cifra diaria, pero desde v417 no se muestran como panel adicional para mantener el cronómetro compacto. `crono-running-premium.js` y Deutsch usan la misma proyección. Desde v420 añade tres premios secretos deterministas y compartidos: Madrugador (0,40 puntos base al empezar antes de las 10:00 y cerrar ≥4 h equivalentes), Remontada (0,60 puntos base si a las 16:00 había <1 h y se termina ≥4 h) y Remontada épica (0,80 puntos base si a las 18:00 había <2 h y se termina ≥4 h); la épica sustituye a la normal y Madrugador puede coexistir. Los puntos se convierten a euros con `goalScale`, por lo que el importe depende del objetivo activo. Desde v421, `secretOpportunities()` expone solo oportunidades activas antes de completar 4 h: Madrugador desde una sesión válida iniciada antes de las 10:00; Remontada desde las 16:00 si a esa hora había <1 h equivalente; Remontada épica desde las 18:00 si había <2 h, sustituyendo a la normal. El cronómetro muestra un único icono discreto y, al tocarlo, tiempo equivalente restante y premio proyectado al objetivo activo.
- Política equilibrada: `policyForDate` usa una transición fija sin persistir un segundo saldo; sesiones ya iniciadas conservan versión. Acumulados v6 a 1–7 h: 0,25 / 0,60 / 1,00 / 1,50 / 2,10 / 2,80 / 3,60 puntos, con tarifa creciente cada media hora e interpolación por segundo. `monthlyAchievements` y `monthlyBonusRows` proyectan niveles por mes con IDs estables; el directo incluye el premio del vigésimo día y coincide con lo guardado.
- `crono-start-layout.css`: preparación compacta solo en `html.platform-ipad`, detectado también con MacIntel + pantalla táctil. Tipo de sesión en selector nativo, modo y botón Iniciar con filas reservadas; columna de preparación explícita que ocupa y centra toda la tarjeta, aro cuadrado y cifras medidos contra su propia celda (`container-type:size`), y controles apilados en paneles estrechos. Respeta el mismo centrado al iniciar, pausar y girar el iPad. Móvil y Windows conservan su composición.
- Los avisos del temporizador se producen al quedar 10, 5, 2 y 1 minutos; el cronómetro avisa cada 15 minutos hasta el límite de 120 min. `push-client.js` registra el run en Supabase y resincroniza al arrancar, volver al primer plano/recuperar red y pausar. El servidor ejecuta cada 30 s y reanuda una pausa vencida tras 5 min; los checkpoints no retroceden y un registro tardío no revive un run cerrado.
- `crono-state-store.js`, cargado antes de `app.js`, conserva el timer en localStorage y en IndexedDB `piano_active_timer_v1`. Recupera la copia más reciente (incluidos cierres en reposo), protege el arranque de sobrescrituras, guarda al ocultar/salir y no depende de ticks en segundo plano. `cronoHydrate()` espera también la recuperación local de bloques terminados antes de reactivar el run y muestra la sesión recuperada; al reabrir tarde un temporizador vencido se guarda una sola vez.
- El audio común de `app.js` y el contexto separado de `metronome.js` detectan estados `suspended`, `interrupted` y `closed`, reconstruyen el grafo tras volver del segundo plano y hacen el último reintento en un gesto del usuario. El clic del metrónomo usa un perfil brillante, estridente y con limitador.
- `study-session-ux.js`: mejoras de UX de sesión/Hoy.
- `crono-resume-layout.js`: layout de reanudación/estado y carga única del tracker de pasajes.
- `crono-running-premium.js`: refinamiento de UI en marcha.
- Registro de sesiones: `openSesionesDetalle()` en app, DOM `modalSesionesDetalle` y `session-log.css`. En iPad se abre desde «Sesiones de hoy» en Hoy o «Horas» en el cronómetro (en todos los temas). Renderiza inicialmente hoy, y un día anterior por scroll, gesto en un día corto o botón; los días sin estudio se omiten. Usa `DailyStudyMinutes.studyBlocks()` para incluir registros manuales/legados sin duplicar espejos. Edita obra, hora y minutos por el guardado común, conserva metadatos de corrección y actualiza espejos; rechaza filas obsoletas si la sincronización sustituye/reordena el historial durante la edición.
- `session-minutes-correction.js`: corrección de minutos/sesiones; valida la identidad de la fila antes de aplicar marcas históricas.
- `daily-study-minutes.js`: total diario canónico desde `sessionPlants`/`forestPlants`, evitando espejos de `sesiones` duplicados; reconoce también los repartos General→pasajes sin revivir el resumen General antiguo.
- Su deduplicador v9 empareja uno a uno los espejos de sesión con plantas temporales por objetivo, tipo de fuente y minutos; conserva registros manuales, correcciones y entradas antiguas sin pareja verificable. Proyecta minutos equivalentes y conserva `rawMins`. Si una planta antigua carece de tipo/factor, hereda los de una sesión económica superviviente vinculada por run/identidad/hora de inicio; un tipo explícito en el bloque siempre prevalece. No fabrica bloques a partir de la evidencia económica.
- Los drawers ofrecen Tareas, Pasajes y Metrónomo, con acceso estable a Profesor. Memoria queda retirada de la interfaz sin borrar tarjetas. Hecho muestra los minutos directamente y conserva los destellos del botón del cronómetro; ya no duplica la caja de destello ni el desplegable de detalles.
- Al seleccionar obra o movimiento, el cronómetro muestra una píldora horizontal de solidez bajo calendario/objetivos y antes de las herramientas. Guarda una observación libre cinco segundos después del último movimiento; pasar a segundo plano o cerrar la sesión vacía de forma segura cualquier valor pendiente.
- El modal Hecho parte del último valor disponible. Si no se modifica —o se vuelve exactamente al valor inicial— no crea un duplicado. La opción «¿Ha habido un pase?» añade un registro a `paseHistory` con el valor actual, fecha, tiempo activo y `runId`.
- En v373 la píldora y su guía usan tres perfiles semánticos: `solo`, `camara` y `acompanamiento`. Cámara/acompañamiento no incluyen memoria como criterio; valoran continuidad, lectura, entradas, escucha, flexibilidad y evidencia real de ensayo. `paseWorkRatingProfile()` respeta primero metadatos explícitos y usa el catálogo curado como fallback.
- En v494 la escala de solidez tiene una fuente única en `app.js` (`PASE_RATING_PROFILES`): obra nueva (`solo`), recuperación (`repertorio`), cámara y acompañamiento, con los mismos cortes (0/15/30/45/60/72/80/90/97) y una descripción por tramo. La escala de cada obra es estable: `obra.solidityScale` (elegida en la guía; `null` = automática) › categoría › origen «recuperación»/obra histórica/tocada en un evento › obra nueva. Píldora, deslizador, guía detallada, «Hecho», registro rápido y tarjetas leen de ahí.
- En v495 las tareas del cronómetro son una sola lista (`task-board.css`): todas las pendientes sin tope, agrupadas por urgencia y con filtro Todas/Personal/Piano; las de piano vuelven a verse. Los avisos y la pausa de tareas siguen usando solo las personales.
- En v496 hay una vista grande de tareas (`cronoOpenTaskBoard`, `#modalTaskBoard`, origen `board`): pantalla completa en el teléfono, ventana amplia en dos columnas en iPad y escritorio. En el iPad (`mv2-tablet`) la hoja de Tareas sube al 84 % y la propia lista es el único contenedor que se desplaza; en el teléfono la hoja muestra las 4 más urgentes y un botón a la vista grande. La pausa de tareas muestra todas las pendientes con desplazamiento propio y el botón siempre visible.
- En v498: (1) sincronización: dos objetos con `id` distinto son registros distintos y no se fusionan campo a campo (JS `DocumentSyncCore.merge` y SQL `document_merge`, migración 20261008151000); un reto nuevo heredaba `completedAt`, logs y premio del anterior. `habitNormalize` además ignora logs, `completedAt` y `rewardClaimedAt` anteriores a `startDate`. (2) Tareas: pintan primero y guardan con `saveDataSoon()` (ahora 900 ms de quietud real, un solo guardado, se vacía antes de sincronizar y al ocultar/cerrar); guardar el documento de ~4 MB costaba ~450 ms por toque. (3) Alta rápida siempre visible en el tablero (`cronoQuickAddTask`, tecla N en el cronómetro); el dictado ya no arranca solo al abrir el compositor (pedía permiso de micrófono). (4) Escritorio 1100–1799 px: la mesa de trabajo ≥ mitad del ancho. (5) Urgentísimas: la cuenta para silenciar sube de nivel (0–5) con cada silencio sin hacerla y con los días pendientes; vuelve a 0 al completar una (`alberto_urgent_ignores_v1`).
- `paseWorkStudyContext()` clasifica la obra solista como `nueva`, `larga-pausa` o `trabajada` usando únicamente bloques temporizados canónicos de `sessionPlants`/`forestPlants`. Se considera trabajada con ≥60 min o ≥2 sesiones en los últimos 3 años; el repertorio histórico estimado por sí solo no infla el estado. La guía Hecho muestra solo el contexto aplicable, resalta el rango actual y oculta la antigua guía redundante sin eliminar su fallback del DOM.
- `saveDraft()` es secundario al bloque permanente: un fallo de cuota no interrumpe el cierre, la píldora ni el guardado posterior. `cronoLoadState()` descarta un timer antiguo cuyo runId ya está registrado; la recuperación de IndexedDB hace la misma reconciliación cuando los bloques llegan después del arranque.

### Pases / pasajes

- Pases y su modal principal todavía tienen bastante lógica histórica en `app.js`.
- `passage-tracker.js/css`: tracker moderno de pasajes difíciles. Cada pasaje conserva `obraId` y, cuando procede, `movId`. La tarjeta lleva su propia píldora líquida; ya no exige abrir el modal frío/caliente.
- Con una obra/movimiento concreto seleccionado, Pasajes muestra solo los pasajes de esa unidad. Con **General**, muestra todos los pasajes guardados de todas las obras; General no crea pasajes sin dueño, por lo que los nuevos se añaden desde una obra/movimiento concreto.
- Si el cronómetro maestro está en General y se activa el timer de un pasaje, ese subtramo se atribuye en `sessionPlants` a la `obraId`/`movId` propietaria del pasaje. El bloque General conserva únicamente el residual no etiquetado. **Invariante:** residual General + atribuciones de pasajes = duración original del cronómetro maestro; nunca sumar el tiempo de pasaje por encima del total.
- El reparto General→pasajes usa hijos canónicos con `passageAllocationSource: 'passage-general-v1'` y metadatos en el padre para que sea idempotente. Un padre General con residual 0 sigue siendo evidencia temporal y bloquea el fallback del espejo antiguo de `sesiones`.
- El tracker es una única instancia que se mueve a la pestaña Pasajes del drawer activo (reposo o marcha), conservando borrador y tiempo al alternar pestañas. Las valoraciones son observaciones libres append-only: tras cinco segundos sin mover el slider guardan `score`, `recordedAt`, `activeElapsedMs`, `masterSessionMs`, `sessionId` y `runId`; un nuevo movimiento reinicia la espera. Su normalizador conserva propiedades futuras y referencias; `commitDraft()` guarda el resumen temporal en la copia principal además del espejo, sin borrar el formato histórico frío/caliente.
- `pase-liquid-direct-touch.js`: gesto táctil de valoración/solidez.

### Tareas

- Datos: `db.cronoTasks`. El cronómetro muestra y cuenta solo tareas personales; las tareas Piano antiguas se conservan sin mostrarse.
- UI/CRUD histórico: buscar `cronoTask`, `renderCronoTasks` y modal `modalCronoTaskEdit` en `app.js`/`index.html`.
- Prioridad dictada (`planning-enhancements-v4.js`):
  - `urgentísimo/urgentísima` → 3
  - `urgente` → 2
  - `normal` → 1
  - sin palabra → 0/blanco
  - la palabra de control se elimina del título.
- `planning-enhancements-v4-speech-fix.js`: en iPhone/iPad restaura Web Speech para que “Añadir tarea” pueda arrancar dictado; no volver a desactivar el micrófono para evitar prompts de permisos.
- Al terminar una sesión, el modal de tareas personales trata `priority=3` (Urgentísima) como una barrera deliberada: cerrar/TOCAR fuera no descarta el aviso; exige dos confirmaciones sucesivas y después una cuenta aritmética simple mientras suena un aviso repetido. Resolver la cuenta solo confirma lectura y silencia el sonido; la tarea permanece pendiente hasta marcarla como hecha, por lo que reaparece tras futuras sesiones. Completarla desde el propio modal cancela inmediatamente la alarma.
- Sync seguro: `task-sync-bootstrap.js` + `task-sync-resilience.js`.
- Existe copia local de rescate interna; la antigua UI manual de “Historial de tareas” fue retirada y **no debe reaparecer** salvo petición explícita.

### Diario (v537)

Detalle de cambios, pruebas y límites: [`docs/DIARIO_ACTUALIZACION_V531_2026-11-09.md`](../docs/DIARIO_ACTUALIZACION_V531_2026-11-09.md).

- `diario.js` usa `field-sizing: content` cuando el navegador lo soporta, evitando medir un campo auxiliar en cada tecla. El ajuste por campo auxiliar fuera del flujo y un frame se conserva como alternativa para navegadores anteriores. Las referencias se reutilizan mientras los encabezados no cambian y se revalidan al salir; la composición del teclado no abre sugerencias intermedias. `dailyJournalEntries` y `journalSections` se guardan normalmente, pero no invalidan las proyecciones de estudio (`_MEMO_IGNORED_SECTIONS`). Diagnóstico y medición: [`docs/CUADERNO_FLUIDO_V533_2026-11-10.md`](../docs/CUADERNO_FLUIDO_V533_2026-11-10.md).

- `diario-sections.js`: catálogo puro por `obraId` y `movId`, combina pasajes existentes (`passageTracker.passages`, sin reescribirlos) y nombres nuevos en `db.journalSections`. El botón «Sección» y `@` (al principio de una línea o después de un espacio) abren sugerencias solo dentro del movimiento del bloque (sin movimiento corresponde a General). Los nombres se deduplican por obra y movimiento; una consulta sin tercer argumento conserva la API histórica de toda la obra. Seleccionar inserta un encabezado `[[Nombre]]` legible en su propia línea, conservando el texto anterior y posterior; la entrada conserva `obraId`, `movId` y `sectionRefs` con IDs estables. Los campos nuevos usan el guardado/fusión habitual, sin otro escritor. Se conserva el texto histórico si se renombra/elimina un pasaje. No se crean relaciones por coincidencias de nombres entre obras.
- Cabecera compacta: título breve con número de movimiento (o su nombre si no tiene número) y duración; el botón «···» (nombre accesible «Detalle del estudio») despliega título completo, movimientos, intervalo y contexto de las notas del cronómetro. Desde v534, fechas, títulos, notas, listas y secciones comparten la letra manuscrita Kalam local (`fonts/`, licencia OFL), precacheada para uso sin conexión. Hoja cálida con margen único y pauta tenue, sin recuadros ni bandas de color; sin rótulos repetidos en las notas libres. Misma letra al editar y leer, también en el libro y pantalla completa. Los tramos canónicos y el guardado no cambian. Se reconocen referencias a cualquier tramo de un bloque agrupado, y las notas históricas conservan su contexto `about` al editar. `scripts/check-runtime.mjs` incluye las fuentes locales en la auditoría de precaché.

- `diario.js/css`, vista `#view-diario`, pestaña propia en la barra (6 en el móvil, 7 en el iPad; `diario.css` ajusta la rejilla). Una página por día: los bloques salen de `DailyStudyMinutes.studyBlocks` (mismos tramos canónicos), tramos seguidos de la misma obra y movimiento con pausas ≤ 20 min se juntan y los pases van aparte. Las notas del cronómetro (`plant.notes`) se ven sin editar.
- Lo escrito son entradas de **`db.dailyJournalEntries`** (el diario de siempre): con `ref` (`p:<id del primer tramo>`) y `about` (obra, movimiento y horas en texto) si van sobre un bloque; sin `ref` es del día. `day` = día del bloque. Se guarda al escribir (`saveDataSoon`); vaciar y salir de la línea la quita (lápida por id del documento). Un comentario cuyo bloque desaparece queda como entrada del día. El paquete para IA imprime `sobre <about>`. `Diario.day()`/`Diario.write()`/`Diario.spreadOf()` son puras; pruebas `tests/unit/diario.test.js`, `tests/e2e/diario.spec.js`.
- **Libro de escritorio (v526)**: con `platform-windows` y ≥ 1200 px el Diario ocupa toda la pestaña como un libro: dos días a doble página (`spreadOf`: se cuenta desde hoy de dos en dos, hoy siempre a la derecha en la última), hojas de cuaderno sin marcos por entrada, con desplazamiento propio y ritmo tipográfico común (`--dia-line`). Pasar de hoja: `turnTo` dibuja la página real ya nueva y encima una capa inerte (`.dia-turning`, copias) con la hoja girando en 3D; `finishTurn` la quita. La tapa se abre la primera vez que se entra (`playOpening`). Con `prefers-reduced-motion` no hay giro. Móvil, iPad y Windows estrecho siguen con una página por día. Cada escrito usa el día de su página (`data-day`), no `current`.

- Desde v536, `Diario.typingDelay()` protege las ráfagas de escritura y composición. Desde v537, el escritor común espera hasta 15 s sin teclear (o salir/ocultar el editor) antes de preparar/fusionar instantáneas grandes de nube, también después de respuestas de red. `saveDataSoon` mantiene su guardado local a 900 ms y reinicia una subida ya programada. Si hubo nuevas ediciones durante una subida, `syncPendingCloudChanges` programa la siguiente con el intervalo normal; solo los lotes del mismo estado continúan sin pausa. Antes de aceptar nube se confirman las ediciones locales pendientes para preservar sus relojes. No hay escritor paralelo, borradores independientes ni cambio en CAS/tombstones. Prueba: `tests/e2e/diario-cloud-typing.spec.js`.

- Trackpad: el gesto horizontal acumula distancia para avanzar una o varias páginas (dos días por hoja en escritorio); fija el eje del gesto y respeta scroll vertical, zoom y composición. No avanza más allá de hoy; salir del editor confirma sus referencias antes de cambiar de día. Detalles y medición: [`docs/DIARIO_MOVIMIENTOS_V535_2026-11-11.md`](../docs/DIARIO_MOVIMIENTOS_V535_2026-11-11.md).

---

## 5. Eventos, concursos y proyectos personales

### Modelo

Tipos y estados son conceptos separados.

Tipos habituales:
`Concierto · Concurso · Examen · Grabación · Clase · Audición · Otro`

Estados:
`Confirmado · Planificado · Standby · Descartado · Completado`

- `event.obras` conserva el conjunto de obras enlazadas a nivel padre/compatibilidad. Si una obra tiene movimientos, la selección explícita actual se refleja además en `professorMovements`, `movimientosObjetivo` y `repertorioPlanificado` (`obraId + movimientoId`).
- Al marcar una obra con movimientos se incluyen todos por defecto; el usuario puede dejar un subconjunto. Un evento antiguo con la obra marcada pero sin detalle de movimientos se interpreta como **obra completa**. Los hitos de concurso que espejan el repertorio padre conservan también la selección por movimiento.
- Deadlines/milestones pertenecen al evento padre.
- Diferenciar deadline oficial, fecha objetivo de grabación y requisito real de vídeo.
- Un concurso en Standby pesa menos que un compromiso confirmado, pero **solo puede influir musicalmente si tiene repertorio enlazado**.
- Si un evento no tiene repertorio, la app/Profesor debe decir `NO_ENLAZADO`; nunca adivinar obras.

### Archivos

- `event-planning.js`: núcleo de planificación de eventos/concursos + seed detallado del dossier 2026–2027.
- `body-log.js`: deporte (tipo y minutos) y sueño (bien/regular/mal) en Hoy, hoja del día y resumen del Profesor.
- `event-dedupe.js`: quita copias repetidas de concursos y plazos del dosier tras descargar la nube (el antiguo seed `competition-planning-seed.js` se borró).
- `event-planning-ui-v2.js/css`: interfaz móvil/modal de concurso.
- `event-planning-enhancements.js/css`: mejoras posteriores del modelo/UI.
- `event-repertoire-picker.js/css`: búsqueda, filtrado y presentación del selector de repertorio de un evento.
- `event-movement-selector.js`: selección explícita por movimiento; mantiene compatibilidad con `event.obras`, persiste el subconjunto y sincroniza las relaciones por movimiento.
- `event-sync-core.js`: fusión/sync de eventos.
- `event-data-protection.js`: protección de eventos frente a pérdidas/reemplazos.
- `historical-events.js` / `historical-events-details.js`: histórico y detalle.
- `planning-enhancements-v3.js`: mejoras previas, enlaces oficiales y guía de solidez.
- `planning-enhancements-v3-fix.js`: parche idempotente/observer del v3.
- `planning-enhancements-v4.js`: dashboard de proyectos personales + prioridad dictada + semántica musical refinada.

### Proyectos personales

`planning-enhancements-v4.js` añade la sección “Proyectos personales”. Cada proyecto conserva una barra de progreso 0–100 y puede usar:

- horizonte abierto (`fechaFlexibleTipo: 'sin-fecha'`), sin urgencia artificial;
- fecha exacta; o
- mes objetivo flexible (`fechaFlexibleTipo: 'mes'`, `fechaObjetivoMes: 'YYYY-MM'`, rango desde/hasta mes).

No presentar un día inventado como si el usuario lo hubiera elegido. El Profesor recibe también los proyectos generales sin repertorio y los organiza por estado/progreso sin convertirlos en prioridad musical. `event-planning.js` preserva todas las relaciones movimiento–evento al normalizar, incluidas las de proyectos.

---

### Dosier de concursos (sección «Concursos», v481)

- `concursos-dossier.js/css`, vista `#view-concursos` (escritorio: barra lateral; móvil/iPad: mosaico en Hoy). No forma parte del gesto lateral.
- Datos: `db.concursosDosier.concursos = [{id, ficha, importado, origen, interes}]`. `ficha` es la ficha completa como **texto JSON** a propósito: reimportar la sustituye entera (un objeto con listas sin id se uniría a la versión vieja en `mergeRemote`). `interes` (`si`/`no`/`null`) es de la persona y no se pisa al importar.
- `db.perfil.fechaNacimiento` (por defecto 1999-02-19): edad y elegibilidad se calculan siempre con la regla exacta de cada concurso (`nacidoDesde/Hasta`, `min/max/aFecha`, `sinLimite`); nunca se guardan.
- Formato de importación `dosier-concursos-piano` v1: `docs/DOSIER_CONCURSOS_FORMATO.md` (botón «Instrucciones para la IA»). Primera carga: `data/concursos-dosier.json` (24 concursos, bases oficiales consultadas el 2-10-2026; fuentes en `data/concursos/*.json`, se junta con `node scripts/build-competition-dossier.mjs`). El seed no pisa fichas verificadas después.
- «Añadir a mi plan» usa `EventPlanning.importDossierEntry` con el mismo origen `dossier-2026-2027:<id>` que el seed antiguo: los concursos ya planificados quedan enlazados sin duplicarse. Si fechas/plazo del plan difieren del dosier se ofrece `syncDossierDates`; nunca se cambian solos.

### Oportunidades: festivales, becas y seguimiento (v483)

- La vista `#view-concursos` se llama ahora **Oportunidades** (barra lateral y mosaico de Hoy). Marcado fijo: `#opTabs` (pestañas Concursos · Festivales · Becas · Seguimiento, recordada en `localStorage alberto_oportunidades_tab`), `#cdPanel` (el dosier de concursos pinta aquí: `concursos-dossier.js` busca `#cdPanel` antes que `#view-concursos`) y `#opPanel`.
- `oportunidades.js/css` (`OportunidadesCore` UMD + vista). Fichas en `db.oportunidades.fichas = [{id, tipo, ficha, importado, origen, interes}]`, con la **misma regla de texto JSON** que los concursos. Formato `dosier-oportunidades` v1 (`docs/DOSIER_OPORTUNIDADES_FORMATO.md`); dosier inicial `data/oportunidades-dosier.json` (`seedVersion`, no pisa fichas verificadas después). La edad se calcula con `ConcursosDossierCore.eligibility`.
- **Seguimiento**: `db.oportunidades.contactos = [{id: 'ct-…', nombre, tipo, persona, email, telefono, nota, oportunidadId, estado, enviado, ultimoContacto, proximo, creado, archivado}]` — registros con id, así que la sincronización los une uno a uno. Estados `pendiente → enviado → llamado → conversando → cerrado | descartado`; «Email enviado» y «Llamé» fijan `proximo` a +7 días (`FOLLOW_UP_DAYS`). Nunca se borra: se archiva. Tabla en escritorio, tarjetas ≤ 900 px. La insignia roja de la pestaña cuenta solo seguimientos vencidos (`followSummary().calls`), no los «Por contactar».
- Pruebas: `tests/unit/oportunidades.test.js`, `tests/e2e/oportunidades.spec.js` (reloj fijo 3-10-2026).

## 6. Profesor virtual

El Profesor es una feature central. **No sustituirlo por un ranking determinista sin chat:** su objetivo es construir un Superinforme y abrir ChatGPT con el contexto musical.

### Cadena de módulos

1. `professor-core.js` — construye el informe por movimiento: solidez/evidencia, dificultad, estudio reciente, última práctica, recuperación, eventos, etc.
2. `professor-report-normalizer.js` — compatibilidad con informes antiguos; schema 3 ya contiene los totales normalizados y no se recalcula.
3. `professor-context-enrichment.js` — estado diario fechado y actividad digital con evidencia de frescura; no escribe caché remota por render/guardado.
4. `professor-competition-deadline-bridge.js` — conecta deadlines/concursos.
5. `professor-event-gate.js` — **filtro duro de repertorio por eventos**.
6. `professor-duration-policy.js` — duración diaria + hora real + alternativas.
7. `professor-dashboard.js` — vista Profesor, botones y prompt maestro.
8. `professor-event-gate-ui.js` — UI auxiliar del filtro; su observer debe ser acotado para no crear bucles de MutationObserver.
9. `professor-handoff-resilience.js` — `buildReportAsync()`, codec reversible `PIANO_PROF_V4`, archivo Blob con instrucciones + contexto y transferencia única.
10. `professor-temporary-chat.js` — apertura de chat temporal cuando está disponible.
11. `professor-report-worker.js` — ejecuta los mismos algoritmos musicales sobre una captura inmutable, fuera del hilo de interfaz. El fallback usa el mismo informe completo.

Schema 3 añade `recentStudyDays`: hasta 90 días locales con minutos por obra/movimiento a partir de la misma práctica deduplicada; el historial completo permanece en `sourceContext`. Conserva `works`, todas las unidades/movimientos con `sourceMovement`, registros originales en `sourceContext` (historial, sesiones, eventos, concursos, tareas, pasajes, horarios y sesión en curso). Los tiempos de obra sin movimiento nunca se distribuyen. Dificultad desconocida y valor usado para estimar se distinguen. La solidez mantiene fecha original y confianza. Proyectos mensuales: `datePrecision: 'month'`, `day: 'YYYY-MM'`, `at: null`; `calculationRange` es solo auxiliar. Los IDs, nunca nombres parecidos, identifican entidades.

### Regla de ranking actual — CRÍTICA

`professor-event-gate.js` (`PROFESSOR_EVENT_GATE_V2`):

- El Profesor empieza por **eventos/proyectos futuros con repertorio explícitamente enlazado**.
- Obra/movimiento sin ningún evento/proyecto futuro enlazado → **prioridad musical 0 y fuera del plan diario**.
- Esa unidad sigue presente en el contexto completo. El filtro decide elegibilidad del plan, no descarta datos del informe.
- No mantener/reactivar una obra solo porque esté fría, tenga solidez baja, dificultad alta o muchas horas históricas.
- Evento sin repertorio = advertencia; no genera prioridad musical.
- Solo después del filtro: urgencia × riesgo × coste restante, solidez, dificultad, estudio reciente, velocidad, saturación, etc.

### Duración del día — CRÍTICA

`professor-duration-policy.js` (`PROFESSOR_DURATION_PREFERENCE_V3`):

- `professorSettings.dailyHours` guarda 4, 5 o 6 (6 = «6+» en la UI). Es referencia TOTAL diaria, descontando lo ya estudiado; no techo ni obligación. Sin ajuste previo, 4 h. Condición del turno > preferencia guardada > cifras antiguas del prompt. El event gate ya no impone 4 h.
- El Profesor puede recomendar menos o ampliar según carga real, calidad y disponibilidad. `6+` no obliga a 7 h ni fija un techo.
- Usa la **hora local real del instante de la consulta** y reconstruye el informe al pedir consejo.
- Al ampliar tiempo puede:
  - ampliar un bloque existente;
  - dar un segundo bloque a la misma unidad;
  - añadir otra unidad enlazada;
  - combinar las anteriores.
- Debe optimizar valor marginal, no variedad artificial ni “más de lo mismo” automáticamente.
- Para HOY/LO QUE QUEDA: **“Si aun así quieres ampliar”** usa escalones relativos a la preferencia: 4→5/6, 5→6, 6+→7 opcional. Siempre obra + movimiento + minutos + propósito; no rellenar si falta trabajo útil. En semana la referencia es diaria, no una cuota semanal rígida.

### Handoff a ChatGPT

- `PIANO_PROF_V4`: R metadatos, W campos idénticos de obra, E eventos idénticos, C columnas comunes, U todas las unidades (schema→C, work→W, refs→E), P prioridades. Las listas de objetos homogéneos pueden usar `$columns`/`$rows` si ahorran espacio; `$object` escapa claves reservadas. `decodeContext(denseContext(report))` reproduce todos los campos JSON, incluidos desconocidos, nulls y vacíos, sin redondeos ni top-N. Conserva lectura V3; V4 incompleto se rechaza si falta el marcador final.
- Evitar volver al patrón antiguo de construir un prompt completo enorme **y** otro URL-prompt separado: podía congelar iPad.
- Los botones preparan un único archivo con prompt, condición del turno, preferencia, hora local y contexto. `transferArtifact()` crea el Blob en el Worker, que devuelve solo archivo/metadatos, nunca informe + strings enormes al DOM. La vista ofrece guardar/compartir archivo, copiar todo como un mensaje y abrir ChatGPT vacío (sin mensaje preliminar). Por encima de 32.000 caracteres recomienda archivo. No se vuelca el informe en un textarea; copiar usa ClipboardItem/Blob si está disponible. `buildSafeChatGptUrl()` conserva compatibilidad para consumidores directos pequeños (12.000 caracteres URL), pero la transferencia visible siempre abre ChatGPT vacío. No existe adjunto automático entre sitios.
- Informe nuevo con hora local real en cada consulta. Si cambian revisión, condición o preferencia durante el cálculo se vuelve a capturar; 3 intentos como máximo. Preparación concurrente bloqueada y Worker con timeout de 30 s. Copiar/descargar/compartir rechaza un archivo preparado con revisión u opciones antiguas; editar nota/horas/prompt invalida la transferencia. Fallos de Worker se muestran, sin caer silenciosamente en el cálculo pesado del hilo de interfaz; navegadores sin Worker conservan fallback.
- La sesión activa se captura con notas, pausas y minutos efectivos; entra una sola vez en HOY, queda marcada como no guardada y no cuenta si es descanso o su runId ya está registrado.
- Botones/modes habituales: organizar hoy, lo que queda de hoy, qué estudiar ahora, próximos 7 días.
- `professorSettings.masterPrompt` permite prompt maestro personalizado.

---

## 7. Calendario, actividad y aulas

### Google Calendar

- `google-calendar.js`: integración/estado del calendario.
- El Profesor puede leer eventos Google, pero por defecto esos eventos no tienen repertorio musical enlazado salvo puente explícito.
- Migración: `202608170002_google_calendar.sql`.

### Actividad

- `activity-core.js`: helpers/modelo.
- `activity-dashboard.js`: dashboard de actividad digital, visible dentro de **Sesiones → Historial**; la fixture aislada conserva el fallback junto al resumen.
- `activity-self-tracker.js`: registro automático/propio.
- `activity-tracker/`: recursos relacionados.

### Piano Rooms

- **Aulas** está integrada directamente en **Hoy** y conserva dos paneles internos: `Mis reservas` (Asimut, predeterminado) y `Piano Rooms` (legado/local). La antigua ruta `salas` redirige a Hoy y desplaza hasta el dashboard para mantener enlaces guardados.
- `reservation-dashboard.js` + `reservation-dashboard.css`: estado Asimut en vivo, selector Alberto/Emma, reservas, cuotas, salud del monitor y controles permitidos. Lee `reservation_monitor_state` y escribe únicamente en `reservation_monitor_commands`; nunca llama a Asimut. La misma superficie usa Realtime y sondeo de respaldo de 60 s.
- `piano-rooms-core.js`: lógica de disponibilidad/estado del monitor local. Sólo sondea `localhost:8765` mientras su panel interno está visible.
- `piano-rooms.css`: UI.
- `piano-rooms.js`: **además** de Piano Rooms, hoy es el bootstrap general de muchos addons. No renombrarlo/refactorizarlo casualmente. En v373 carga `ensemble-repertoire-catalog.js` justo después de `work-structure-catalog.js` y las versiones contextuales de `planning-enhancements-v3/v4`.

### Puente del monitor Asimut

- Consola local breve: `scripts/monitor/console-reservations.ps1`, desplegado junto al monitor externo y llamado por sus lanzadores. Presenta actividad real de reservas, motivos y segundos previstos de espera táctica (incluidas opciones en paralelo); conserva stdout/stderr completos y lee también el log de actividad existente. No llama a Asimut/Telegram ni cambia decisiones de reserva. `-FollowOnly` permite ver una ejecución activa sin reiniciarla. Instalación, atribución de cancelaciones y pruebas: [`docs/MONITOR_CONSOLE.md`](../docs/MONITOR_CONSOLE.md).

- Migración `202609080001_reservation_monitor_dashboard.sql`: tablas separadas para tokens, estado y órdenes; RLS por `auth.uid()`, privilegios mínimos y publicación Realtime.
- Edge Function `reservation-monitor-ingest`: autentica el monitor con un token local hasheado en servidor, sanea la instantánea, entrega órdenes y recibe acuses. La clave `service_role` nunca llega a Python ni al navegador.
- El archivo externo `study_dashboard_bridge.py`, junto al monitor de escritorio, publica con cola no bloqueante y entrega las órdenes al hilo principal. Las llamadas al dashboard reutilizan la lectura ya hecha para Telegram y no aumentan peticiones a Asimut.
- Clases protegidas: el monitor externo trata `ini`–`fin` como horario imprescindible y `margen_ini`/`margen_fin` como extremos opcionales. `scripts/monitor/class_reservation_plan.py` prioriza la clase completa en una sola aula, aunque deba renunciar a extremos de reservas anteriores; después optimiza márgenes y conservación de tiempo. Integra las transacciones existentes, sin escritor alternativo. Parche, despliegue y pruebas: [`docs/MONITOR_CLASS_PRIORITY.md`](../docs/MONITOR_CLASS_PRIORITY.md).
- Aulas → Ajustes permite elegir la duración máxima individual desde móvil, iPad y escritorio. `monitor.max_reservation_minutes` es el valor confirmado por cada perfil; la orden absoluta `set_max_reservation` (`payload.minutes`, 30–1440) lo guarda en el `max_reserva*.json` del monitor. La app espera su confirmación; un monitor antiguo muestra el control deshabilitado y pide actualizarlo. Se conservan las cuotas RF/SZ y la disponibilidad. Integración y actualización del monitor: `docs/MONITOR_MAX_RESERVATION.md`.
- Aulas → Ajustes → **Huecos bloqueados** (v527) lista lo que el monitor no volverá a coger porque se canceló o acortó una reserva (`monitor.no_rebook_slots`: `{key, room, date, start, end}`, `room: null` = todas las aulas) con «Permitir» y, si hay más de uno, «Permitir todo». Orden `allow_rebook` con `{key}` o `{all: true}`, igual que `permitir` en la ventana del monitor. Un monitor antiguo no publica la lista y la sección no aparece. Prueba del monitor: `tests/monitor/test_allow_rebook.py`.
- Los controles web son declarativos y están limitados por constraint/whitelist: pausa, objetivo hoy/mañana, modos operativos y toggles de monitor. Cancelar o modificar reservas no forma parte de esta primera superficie.
- La solidez directa de obra/movimiento y de cada pasaje se registra tras 5 s sin cambios. Toda `.pase-liquid-meter` queda excluida del gesto horizontal global de navegación para que el arrastre no mueva la pantalla. La obra dispone de una guía de escala plegable justo encima de la píldora y cada pasaje muestra el descriptor semántico junto al número durante el movimiento.
- `passage-tracker.js` presenta una curva de aprendizaje plegable con selector de obra/movimiento y pasajes. Acumula el tiempo activo real por sesión (`runId`/`sessionId`) y conserva los historiales antiguos sin tiempo usando el orden de registros como eje alternativo; no fabrica duraciones.

---

## Deutsch · alemán y hucha virtual

- Entrada compacta **Hoy → Deutsch**, entre resumen y Aulas, sin añadir pestañas inferiores. `#view-deutsch` usa `showView` y `app:viewchange`. Los módulos se cargan directamente después de `app.js` en `index.html`.
- `german-study.js/css`: portada simple centrada en tarjetas por clase/tema, importación visible, modo Anki y estudio libre. Ambos modos comparten el taxímetro, el objetivo económico y la evidencia de tiempo. Durante una sesión, el taxímetro replica la jerarquía visual del de piano: `ALEMÁN HOY` muestra únicamente la aportación alemana del día en euros y céntimos, mientras `OBJETIVO TOTAL` muestra por separado el saldo compartido de piano + alemán; así una sesión nueva de alemán comienza visualmente en 0,00 € aunque ya haya recompensa de piano. Antes de 15 min la aportación alemana se marca pendiente y después se consolida. El objetivo compartido se puede renombrar, cambiar de precio o eliminar; la eliminación es lógica y conserva la evidencia interna de sesiones. Editar precio previsualiza el saldo reconstruido con las mismas sesiones y la política conservada. El saldo pertenece exclusivamente a ese objetivo, se limita a su precio y no genera remanente transferible. Las fichas/ejercicios antiguos se conservan en datos por compatibilidad, pero no aparecen ni entran en las nuevas colas. No escribe en colecciones pianísticas salvo la lectura del ledger compartido y funciona offline.
- `german-import.js`: JSON `german-study-pack.v1` canónico y CSV de tarjetas; validación completa antes de insertar, máximo 2 MB/2.000 elementos, IDs SHA-256 y duplicados de contenido normalizado. Esquema y contrato: `docs/DEUTSCH.md`, `docs/german-study-pack.v1.schema.json`. Sin API de IA.
- `german-srs.js`: SRS determinista derivado de revisiones, con vencidas → hasta 10 nuevas → repaso si no quedan pendientes. La UI muestra vuelta de tarjeta, intervalos y cuatro valoraciones (Otra vez/Difícil/Bien/Fácil), con teclado Espacio y 1–4. El soporte de ejercicios permanece solo para leer sesiones antiguas.
- `german-session.js`: evidencia de tiempo por sesión/día local, cierre idempotente y recuperación pausada. Tarjetas pausa al ocultar/salir, tras 5 min sin interacción o gaps >5 s. Estudio libre, iniciado explícitamente, admite segundo plano e inactividad para fichas o escucha externa, pero pausa al cambiar de sección o cerrar. Checkpoints cada 10 s y Web Locks (lease local de fallback) evita dos pestañas contando la misma sesión.
- `german-rewards.js`: desde el 20-09-2026 usa un programa de implantación versionado. v1 conserva la curva generosa `(0,0),(900,1),(1800,1.25),(2700,1.55),(3600,2)` hasta conseguir **15 días ≥900 s dentro de una ventana móvil de 21 días** contando solo desde esa fecha; el día 15/21 sigue en v1 y v2 empieza al día siguiente con `(0,0),(900,.5),(1800,.8),(2700,1.1),(3600,1.4)`. Cada 7 días consecutivos cualificados añade una fila compartida determinista de +1 punto; una interrupción reinicia ese bloque. Los días anteriores a la transición conservan su política histórica y no se reprician. Escala `clamp((importe/150)^0.45,0.5,15)` y racha `1+min(.25,floor(días/4)*.05)` se mantienen. El dashboard muestra el progreso de implantación y la tarifa vigente. El ledger combinado intercala alemán, bonus y piano cronológicamente y aplica un único límite al saldo del objetivo.
- Persistencia: `db.germanStudy` dentro de `user_data.data`, con `materials` (cards/exercises), `reviews`, `sessions`, `goals`, `ledger`, `effortWallet`; `db.pianoRewards.sessions` conserva únicamente evidencia económica de sesiones pianísticas terminadas. Usa guardado/sync común y merge conservador; **sin migración nueva**. Sesiones y ledger se reconstruyen después de merges, nunca se suman proyecciones offline. La cartera migra saldo previo limitado a sus costes iniciales; piano desde v5 y sesiones nuevas de alemán (`sharedEffortVersion:1`) aportan esfuerzo compartido. Los objetivos son proyecciones del mismo saldo y `displayGoalId` elige el mostrado en el cronómetro. Canjear conserva un recibo de puntos gastados y archiva el objetivo.
- Tests: `german-study` unit/E2E/visual; regresiones PostgreSQL de merge y guardas de actualización. `UpdateSafety` y `update.html` bloquean promoción con una sesión de Deutsch local sin terminar.

## 8. PWA y actualizaciones

- `manifest.json`: manifiesto.
- `sw.js`: caché, precache, push y política de actualización.
- Caché anterior documentada `estudio-v431`: `app.js`, `document-sync-core.js`, `local-save-resilience.js` y sus loaders usan v431; `daily-study-minutes.js`, `piano-rewards.js`, `crono-running-premium.js`, `manual-study-activity.js`, `effort-incentives-ui.js` y `chamber-factor-migration.js` usan v430 para aplicar Cámara ×0,5 también de forma histórica; `styles.css` v427 y `study-time-breakdown.js/css` v424 permanecen sin cambios. Se conserva la interfaz compacta del taxímetro y las oportunidades discretas de premios secretos. Los módulos no modificados conservan sus URL.
- Cambios de runtime desplegados deben seguir la convención del repo de incrementar cache del SW y añadir nuevos assets al precache cuando corresponda.
- `update-safety.js` protege el estado local antes de activar nueva versión; la sincronización remota pendiente se conserva y no impide actualizar con copia durable verificada. «Buscar actualización» consulta exclusivamente `UpdateSafety.checkForUpdate()`; no sondea `app.js` con queries desconocidos ni activa automáticamente. `APP_VERSION` actual es `2026-10-18-barra-y-avisos-v513`; el límite de caché PWA es `estudio-v513`. Las URL exactas se comprueban en el manifiesto `ASSETS` de `sw.js` y con `npm run check`.
- Solo acepta `SAFE_SKIP_WAITING` con `safe: true` y mantiene vivo el evento hasta que `skipWaiting()` se resuelve. Sin cronómetro ni píldora Hecho activos y con copia durable del contenido actual; cualquier edición durante la comprobación cancela la promoción. La navegación forzada desde `activate` nunca se espera dentro de `event.waitUntil`: el fetch de esa navegación espera a que termine la activación. `controllerchange` recarga una vez; la primera toma de control no recarga. `update.html` es una vía de recuperación servida por red: crea una copia durable, activa el worker en espera y reabre la app sin borrar cachés, almacenamiento ni registro del SW.
- Shell y assets versionados se sirven desde su caché para no mezclar A/B. Se retienen el caché actual y el anterior, respetando cachés ajenos. Un asset antiguo ausente devuelve 503 en lugar de código nuevo bajo una URL vieja.
- `scripts/check-runtime.mjs` recorre loaders e importaciones del worker y contrasta los assets con precache, sintaxis y query versions. También detecta cargas DOM por helpers `id,src` e inyecciones literales con IDs distintos; permite un ID compartido y separa los imports del Worker. Playwright comprueba que la persistencia se ejecuta una sola vez.
- `push-client.js` + migraciones `202607230001/2_*`, `20260907205158_timer_notifications_10_5_1.sql` y `20260916093251_timer_notifications_10_5_2_1.sql`: push, calendario 10/5/2/1, pausas automáticas y protección de cierres/checkpoints. Regresiones: `piano-study-accounting`, `crono-state-store`, `push-schedule-postgres` y E2E `crono-study-recovery`.

Documentación pura (`.md`, instrucciones de IA) no necesita bump de SW porque no altera la PWA servida al usuario.

---

## 9. Código dormido / documentos históricos

- `mystery-house.js` y los estilos `.house-*` siguen en el repositorio, pero ya no se entrega markup ni navegación Casa. `piano-rooms.js` conserva la redirección de compatibilidad hacia Profesor/sesión. Tratar el paquete como **dormido/retirado**, no como feature visible activa.
- **Pulso eliminado**: sin vista `view-pulse`, navegación, gráficos, barras fluidas, ajuste de visibilidad, listeners ni renderizadores. La navegación legacy `pulse` abre Hoy. Se conservan datos antiguos (`pulseDeletedIds`, colecciones de registros y preferencias locales) sin uso de esa interfaz. El pulso musical del metrónomo y las animaciones de guardado permanecen.
- `CLAUDE.md` contiene mucha historia útil pero también estados ya superados y contradicciones actuales. **No usarlo como mapa canónico.** Consultarlo solo si una tarea necesita contexto histórico concreto.
- `AUDITORIA_GRAFICA_Y_FRONTEND.md` y `AUDITORIA_Y_HOJA_DE_RUTA.md` son grandes; leer solo si la tarea trata de esas auditorías/roadmap.

---

## 10. Dónde mirar para X

| Quiero cambiar… | Mirar primero |
|---|---|
| navegación / shell | `index.html`, `app.js` (`showView`) |
| diario (comentarios por bloque de estudio) | `diario.js`, `diario.css` |
| Deutsch / alemán / hucha | `german-study.js/css`, `german-rewards.js`, `german-session.js`, `german-srs.js`, `german-import.js`; contrato en `docs/DEUTSCH.md` |
| Cronómetro / hábitos / trofeos | `app.js` + `timer-core.js` + `timer-objectives.js` + `habit-trophies.js/css` + `crono-*` |
| tareas | `app.js` (`cronoTask*`) + `planning-enhancements-v4.js` + `task-sync-*` |
| sync/pérdida de datos | `document-sync-core.js`, `data-core.js`, `sync-core.js`, `*-resilience.js`, migraciones Supabase |
| biblioteca de obras | `obras-unified-library.js`, `obras-redesign.js`, `obra-premium.js` |
| catálogo de obra nueva | `work-catalog.js`, `ensemble-repertoire-catalog.js` |
| movimientos/estructura | `work-structure-catalog.js`, `ensemble-repertoire-catalog.js`, `app.js`, modelo de obra |
| dificultad | `work-difficulty-model.js`, `work-difficulty-integration.js` |
| solidez/readiness | `solidity-model.js`, `readiness-core.js`, `readiness-pill-model.js` |
| slider/píldora táctil | `pase-liquid-direct-touch.js` |
| pases/pasajes | `passage-tracker.js`, `daily-study-minutes.js`; buscar `Pase`/`paseHistory` en `app.js` para pases históricos |
| eventos | `event-planning.js`, `event-repertoire-picker.js`, `event-movement-selector.js`, `event-sync-core.js` |
| concursos | `event-planning.js`, `event-dedupe.js`, `event-planning-ui-v2.js`; dosier/edad: `concursos-dossier.js` |
| proyectos personales | `planning-enhancements-v4.js` |
| Profesor / ranking | `professor-core.js`, `professor-event-gate.js` |
| Profesor / horas y hora real | `professor-duration-policy.js` |
| Profesor / abrir ChatGPT | `professor-handoff-resilience.js`, `professor-temporary-chat.js`, `professor-dashboard.js` |
| Google Calendar | `google-calendar.js` |
| PWA/cache/update | `sw.js`, `update-safety.js`, `index.html` |
| Piano Rooms | `piano-rooms-core.js`; recordar que `piano-rooms.js` es loader general |
| reservas Asimut en vivo | `reservation-dashboard.js`, `reservation-dashboard.css`, `supabase/functions/reservation-monitor-ingest`, migración `202609080001_*`; monitor externo `study_dashboard_bridge.py` |
| histórico | `historical-repertoire.js`, `historical-events.js` |
| olas (registro de un toque de TOC/obsesión) | `olas.js` (datos `db.olas`, solo se añade; deshacer = `undone:true`); botón en Hoy y capa «Olas» del calendario en `mobile-v2.js/css` |

---

## 11. Comprobaciones

`package.json` define:

- `npm run check` — sintaxis de todos los JS del runtime, existencia de assets, versiones y precache.
- `npm run test:unit` — Vitest, `tests/unit`.
- `npm run test:e2e` — Playwright, `tests/e2e`.
- `npm run test:visual` — Playwright visual, Chromium.
- `npm run test:all` — conjunto completo.

Ejecutar checks dirigidos durante implementación; al final, la batería más amplia razonable para el alcance. No afirmar CI verde sin comprobarla.

Tests representativos relevantes actualmente incluyen sincronización de datos/tareas, eventos, Profesor, historial, readiness, UI de concursos, catálogo de cámara/acompñamientos y gestos táctiles. Buscar por nombre de feature dentro de `tests/` antes de crear un test duplicado.

Auditoría 2026-09-04: `document-compatibility`, `document-postgres` (PGlite), `sync-protocol-audit`, `service-worker-audit`, `professor-audit`, `update-safety-v2`; E2E `professor-persistence-audit` y `pwa-offline-audit`. `pwa-update-lifecycle` prueba A→B con SW, precache y navegación reales (sin red de nube), conserva la sesión y comprueba reapertura; detecta la espera circular que los mocks VM no modelan. Regresión de cierre `crono-finish-regression`: sesión de 36 min con pasaje activo, cuota de borrador y cuota completa, Hecho, persistencia y reapertura sin reactivar el run. `pwa-update-lifecycle` incluye registro con URL antigua y nube pendiente. Regresiones del Profesor V4: `professor-transfer-v4` (tablas reversibles, archivo único, presupuesto y diario) y `professor-file-transfer` (80 movimientos/3.001 registros, sin cálculo pesado en main ni textarea, archivo íntegro, rechazo de copia obsoleta y persistencia de horas). Métrica reproducible: `node scripts/measure-professor.mjs 75`. Informe y límites: `docs/AUDITORIA_PROFESOR_PERSISTENCIA_2026-09-04.md`.

---

## 12. Reglas para agentes para ahorrar contexto

1. Lee este archivo primero.
2. Lee `AGENTS.md`.
3. Si hay tarea planificada: `.ai/runtime/CURRENT_TASK.md` / `WORKPLAN.json` o el equivalente del puente.
4. Busca símbolos exactos con `rg`/code search antes de abrir archivos.
5. **Nunca** leas `app.js`, `styles.css`, `CLAUDE.md` o las auditorías completas por defecto.
6. Abre solo los módulos de la fila “Dónde mirar para X”.
7. Si el mapa resuelve la arquitectura, no la vuelvas a deducir desde cero.
8. Si el código contradice el mapa, corrige el código de la tarea y actualiza este mapa si la diferencia es arquitectónica/material.
9. Mantén este archivo compacto: navegación y contratos; no pegar cuerpos de funciones ni convertirlo en changelog.
- En v506 (rendimiento, medido con un documento de ~4 MB): (1) `memoByData` memoriza cálculos derivados por versión de datos de estudio (`_studyDataVersion`, sube en `_rememberLocalDocument` cuando cambia una sección que no sea de tareas) y por minuto: preparación (`cronoReadinessEstimate`), `cachedPianoStudyState()` y el saldo que `effort-incentives-ui` mira cada 1,8 s. Entrar en el cronómetro pasó de 2,8 s a 0,2 s. (2) Guardado por secciones: `_prepareLocalDocument` solo sigue y fusiona las secciones que cambiaron cuando el disco es exactamente lo último que escribió esta pestaña (`_saveCache`); si no, camino completo. Equivalencia byte a byte probada en `save-fast-path.spec.js`. (3) Búsquedas del último estudio en una pasada. (4) `SFX`: un paso de ventana (cerrar→abrir) o dos sonidos grandes en < 300 ms suenan una vez (`sound-coalesce.spec.js`).

- En v507 (premios por buenos hábitos de estudio): `AchievementRewards.processRows(db, sessions, today)` en `achievement-rewards.js`, llamado desde `PianoRewards.bonusRows`. Funciones puras recalculadas desde la evidencia, solo desde `PROCESS_START_DAY` (2026-10-14), uno de cada tipo al día: pase de tipo grabación 0,25; primer bloque antes de las 11:00 y ≥ 25 min 0,15; bloque cronometrado ≥ 50 min con ≤ 10 min de pausa 0,15; urgentísima (prioridad 3) hecha ≤ 48 h desde `max(createdAt, priorityChangedAt)` 0,10; quinto día con ≥ 30 min de una semana lunes-domingo 0,75 (una por semana). Filas con `progress:'process'` y `process:<id>`: se celebran (rótulo «BUEN HÁBITO DE ESTUDIO») y se listan en Premios (`.study-process-rewards`). Como las tareas no cuentan en `_studyDataVersion`, la memo compartida del saldo incluye la firma de los campos económicos de urgentísimas hechas (`pianoRewardTaskStamp`), también si se corrige una fecha sin cambiar su cantidad.
- En v509 (tareas): `cronoParseTaskText` — «urgentísima»/«urgente»/«importante» (o !!!/!!/!) al principio o al final del texto ponen la prioridad; #piano/#personal, el tipo; se quitan del texto. Hecho → se mueve a los 120 ms. En iPad `Haptics` no pulsa el interruptor oculto de iOS (solo hacía clics audibles).
- En v510 (rendimiento con el documento real de ~4,5 MB, medido con la CPU a 1/4): `_serializeLocalDocument()` arma el texto por secciones una vez y `_rememberLocalDocument(json)` lo reutiliza (también `LocalSaveResilience.persistSnapshot(snapshot, json)`); si solo cambian tareas no se llama a `refreshStudyViews`; `saveDataSoon` espera 900 ms; la sincronización normal espera `CLOUD_SYNC_QUIET_MS` = 8 s sin cambios (`instant-sync-resilience` ya no fuerza `immediate`); la subida parte de `_saveCache.json` si coincide con el disco (`_freshCloudSnapshots` evita el segundo clon) y tras confirmar deja la caché válida. Prueba: `save-fast-path.spec.js`.
- En v514 (calendario): la agenda vive en Google Calendar (calendarios Clases, Concursos y becas, Conciertos, Citas, Pagos y trámites, Tareas) y de ahí en Apple. La app ya no muestra el calendario de mes (pestaña `calTabMes` oculta; `switchCalTab('mes')` abre Eventos) ni el del cronómetro (`renderCronoCalendar` sale al inicio; `setCronoCalendarObjectivesMode` siempre en hábitos). Se conservan la lista de Eventos con sus obras y, en el diseño v2, el mapa del mes de horas/olas.
- En v515 (pases y obras): un pase rápido con el cronómetro en marcha o en pausa (de hoy) descuenta sus minutos del cronómetro (`cronoPaseAbsorbFromRun`: suma a `crono.pausedMs`; en cuenta atrás baja `targetDurationMs`) en vez de sumarlos aparte; si cambias la duración en el pase, queda como `duracion` de esa obra o movimiento (`cronoPaseRememberDuration`). `obra-grouping-migration.js` agrupa obras sueltas como movimientos (Debussy Images I → `debussy-images-1`), reasignando `{obraId}` → `{obraId, movId}`; idempotente, repaso completo al abrir y barato al volver.
