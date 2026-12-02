# Arena RL

Shooter cenital 2D para navegador en el que una política Q-learning aprende a combatir y luego juega contra la persona. Está hecho con HTML, CSS, Canvas y JavaScript nativo; no necesita servidor de juego, frameworks ni dependencias de ejecución.

## Ejecutar localmente

Abre `index.html` en un navegador moderno o sirve esta carpeta con cualquier servidor estático. No hay un proceso de compilación.

## Entrenar y jugar

1. Elige entre 50 y 3 000 episodios y pulsa **Entrenar agente**.
2. Se muestran rondas de ejemplo en la arena; el resto se simula acelerado. Todas actualizan la misma tabla Q.
3. Pulsa **Jugar contra la IA** al terminar.
4. En escritorio, muévete con WASD o flechas, apunta con el ratón y mantén clic izquierdo o Espacio para disparar. En pantallas táctiles aparecen un joystick y un botón de disparo.
5. El agente también aprende del resultado de tus partidas. El modelo queda guardado en `localStorage` de ese navegador. **Reiniciar arena** borra la tabla y los datos guardados.

No se envían movimientos, puntuaciones ni el modelo a un servidor. Cada navegador conserva su propio entrenamiento.

## Dónde está el aprendizaje

- `src/rl-agent.js`: definición de acciones, discretización del estado, política ε-greedy, ecuación de Q-learning, historial y serialización del modelo.
- `src/arena.js`, `trainingStep()`: ejecuta episodios simulados y demostraciones visibles. Ambos pasan por `advanceFrame()`, de modo que las rondas rápidas y las animadas usan el mismo entorno.
- `src/arena.js`, `chooseAgentAction()`: selecciona la acción del agente y actualiza Q con la experiencia acumulada desde su decisión anterior.
- `src/arena.js`, `finishWorld()`: aplica la recompensa terminal por victoria, derrota o empate y registra el episodio.
- `src/arena.js`, `updateBullets()`: asigna las recompensas por acertar y por recibir daño.
- `tests/rl-agent.test.cjs`: pruebas de estados, selección de acciones, actualización Q, persistencia y entradas inválidas.

### Formulación

- **Estado:** distancia discretizada, sector angular al oponente, bandas de salud de ambos combatientes y disponibilidad del arma.
- **Acción:** ocho direcciones o quedarse quieto, cada una combinada con disparar o no disparar (18 acciones).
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
