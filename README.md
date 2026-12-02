# Arena RL

Shooter cenital 2D para navegador en el que una política Q-learning aprende a combatir y luego juega contra la persona. El agente puede moverse en una dirección y apuntar/disparar en otra. Está hecho con HTML, CSS, Canvas y JavaScript nativo; no necesita servidor de juego, frameworks ni dependencias de ejecución.

[Descargar informe de avance](INFORME_ARENA_RL.docx)

## Ejecutar localmente

Abre `index.html` en un navegador moderno o sirve esta carpeta con cualquier servidor estático. No hay un proceso de compilación.

## Entrenar y jugar

1. Elige entre 50 y 3 000 episodios y pulsa **Entrenar agente**.
2. Se muestran rondas de ejemplo en la arena; el resto se simula acelerado. Todas actualizan la misma tabla Q.
3. Pulsa **Jugar contra la IA** al terminar.
4. En escritorio, muévete con WASD o flechas, apunta con el ratón y mantén clic izquierdo o Espacio para disparar. En pantallas táctiles aparecen un joystick y un botón de disparo.
5. El agente también aprende del resultado de tus partidas. El modelo queda guardado en `localStorage` de ese navegador. **Reiniciar arena** borra la tabla y los datos guardados.

No se envían movimientos, puntuaciones ni el modelo a un servidor. Cada navegador conserva su propio entrenamiento.

## Menú y opciones

Desde el menú principal puedes entrar a **Jugar** o a **Opciones**. Allí se puede elegir la duración del duelo entre 15 segundos y 5 minutos, el estilo de exploración del agente, el volumen de música ambiental y efectos, y activar o desactivar las partículas. Los cambios se guardan en el navegador; el temporizador muestra el tiempo restante y presenta una cuenta regresiva visible durante los últimos 10 segundos.

La música espacial, el disparo, los impactos, la victoria y la derrota se sintetizan con Web Audio API, sin descargar pistas ni archivos de sonido. El audio comienza después de una acción del usuario. Los episodios usados para entrenar conservan un máximo de 18 segundos para que el aprendizaje no se vuelva demasiado lento; la duración elegida se usa en los duelos.

El escenario incluye un campo estelar animado, planetas, anillos y una nebulosa. Los impactos hacen que ambos combatientes parpadeen en rojo y muestran el daño recibido.

## Dónde está el aprendizaje

- `src/rl-agent.js`: definición de acciones, discretización del estado, política ε-greedy, ecuación de Q-learning, historial y serialización del modelo.
- `src/arena.js`, `trainingStep()`: ejecuta episodios simulados y demostraciones visibles. Ambos pasan por `advanceFrame()`, de modo que las rondas rápidas y las animadas usan el mismo entorno.
- `src/arena.js`, `chooseAgentAction()`: selecciona la acción del agente y actualiza Q con la experiencia acumulada desde su decisión anterior.
- `src/arena.js`, `finishWorld()`: aplica la recompensa terminal por victoria, derrota o empate y registra el episodio.
- `src/arena.js`, `updateBullets()` y `registerDamage()`: asignan las recompensas por acertar/recibir daño y generan el destello rojo y las partículas.
- `src/arena.js`, `updateTimerDisplay()`: muestra el tiempo restante y el aviso final de 10 segundos.
- `src/audio.js`: genera la música ambiente y los sonidos de disparo, impacto, victoria y derrota.
- `tests/rl-agent.test.cjs`: pruebas de estados, selección de acciones, actualización Q, persistencia y entradas inválidas.
- `src/rl-agent.js`, `deserialize()`: migra automáticamente los modelos anteriores de 18 a 144 acciones, conservando los valores aprendidos de movimiento y disparo.

### Formulación

- **Estado:** distancia discretizada, sector al oponente, sector actual del arma, bandas de salud de ambos combatientes y disponibilidad del arma.
- **Acción:** nueve decisiones de movimiento × ocho direcciones independientes del arma × disparar/no disparar (144 acciones).
- **Rotación del arma:** el agente decide una orientación de apuntado; el arma gira hacia esa orientación sin cambiar la dirección de movimiento del personaje.
- **Recompensa:** acierto `+0.85`, daño recibido `−0.95`, pequeño coste por paso, victoria `+6`, derrota `−6` y empate `0`.
- **Exploración:** ε-greedy con decaimiento desde `1.00` hasta un mínimo de `0.04`.
- **Actualización:** `Q(s,a) ← Q(s,a) + α [r + γ max Q(s′,a′) − Q(s,a)]`, con `α = 0.18` y `γ = 0.92`. Los estados terminales no incluyen valor futuro.

## Pruebas

Necesitas Node.js (sin instalar paquetes):

```powershell
node --test tests\rl-agent.test.cjs
node --check src\rl-agent.js
node --check src\arena.js
```

## Publicación en GitHub Pages

El workflow `.github/workflows/pages.yml` ejecuta las pruebas, habilita Pages y despliega la carpeta como sitio estático al hacer push a `main`. La URL esperada es:

`https://022101096.github.io/JUEGO-CON-APRENDIZAJE/`

La primera publicación requiere que el token del workflow pueda habilitar Pages para el repositorio. Si el propietario no permite esa operación, habilita Pages manualmente en **Settings → Pages → Build and deployment → Source: GitHub Actions** y vuelve a ejecutar el workflow.
