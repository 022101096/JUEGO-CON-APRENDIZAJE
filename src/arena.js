(() => {
  "use strict";

  const WIDTH = 960;
  const HEIGHT = 600;
  const FPS = 60;
  const STEP = 1 / FPS;
  const MAX_SECONDS = 18;
  const DECISION_FRAMES = 8;
  const OPPONENT_FRAMES = 24;
  const MODEL_KEY = "arena-rl-model-v1";
  const HUMAN_SPEED = 225;
  const AGENT_SPEED = 205;
  const BULLET_SPEED = 530;
  const MAX_EPISODES = 3000;
  const $ = (id) => document.getElementById(id);
  const canvas = $("arena");
  const ctx = canvas.getContext("2d");
  const chart = $("rewardChart");
  const chartContext = chart.getContext("2d");
  const heldKeys = new Set();
  const input = {
    mouse: { x: WIDTH * 0.75, y: HEIGHT * 0.5 },
    mouseDown: false,
    touchMove: { x: 0, y: 0 },
    touchFire: false
  };

  let model = RLAgent.createModel();
  let currentWorld = null;
  let trainingRun = null;
  let animationFrame = null;
  let trainingTimeout = null;
  let lastFrameTime = 0;
  let displayWidth = WIDTH;
  let displayHeight = HEIGHT;
  let viewScale = 1;
  let viewOffsetX = 0;
  let viewOffsetY = 0;

  function setStatus(message, kind) {
    const status = $("statusMessage");
    status.textContent = message;
    status.className = `status-message${kind ? ` ${kind}` : ""}`;
  }

  function setTrainingUi(active) {
    $("trainButton").disabled = active;
    $("stopButton").hidden = !active;
    $("episodeCount").disabled = active;
    $("trainingSpeed").disabled = active;
    $("duelButton").disabled = active || model.episodes === 0;
    $("resetButton").disabled = active;
    $("learningState").textContent = active ? "POLÍTICA EN ACTUALIZACIÓN" :
      model.episodes ? "POLÍTICA APRENDIDA" : "AGENTE SIN ENTRENAR";
    $("learningState").classList.toggle("active", active || model.episodes > 0);
  }

  function refreshStats() {
    const recent = model.outcomes;
    const wins = recent.filter((outcome) => outcome === 1).length;
    $("episodesStat").textContent = model.episodes.toLocaleString("es");
    $("winRateStat").textContent = recent.length
      ? `${Math.round(wins / recent.length * 100)}%`
      : "—";
    $("epsilonStat").textContent = RLAgent.epsilonForEpisode(model.episodes).toFixed(2);
    $("statesStat").textContent = model.q.size.toLocaleString("es");
    $("duelButton").disabled = Boolean(trainingRun) || model.episodes === 0;
    drawChart();
  }

  function persistModel() {
    try {
      localStorage.setItem(MODEL_KEY, RLAgent.serialize(model));
      return true;
    } catch (error) {
      setStatus(`No se pudo guardar el modelo en este navegador: ${error.message}`, "warning");
      return false;
    }
  }

  function loadModel() {
    try {
      const saved = localStorage.getItem(MODEL_KEY);
      if (!saved) return;
      model = RLAgent.deserialize(saved);
    } catch (error) {
      setStatus(`No se pudo leer el progreso guardado: ${error.message} Reinicia el modelo para continuar.`, "error");
      $("resetButton").textContent = "↻ Borrar modelo dañado";
    }
  }

  function makeFighter(x, y, team) {
    return {
      x, y, vx: 0, vy: 0, radius: 17, health: 100, maxHealth: 100,
      team, cooldown: 0, aimX: team === "agent" ? -1 : 1,
      aimY: 0, moveX: 0, moveY: 0, wantsShoot: false
    };
  }

  function createWorld(mode, style) {
    return {
      mode,
      style: style || "perseguidor",
      frame: 0,
      time: 0,
      bullets: [],
      player: makeFighter(150, HEIGHT / 2, "player"),
      agent: makeFighter(WIDTH - 150, HEIGHT / 2, "agent"),
      done: false,
      winner: null,
      agentPending: null,
      agentReward: 0,
      totalReward: 0,
      lastAction: null,
      lastReward: 0,
      lastQ: null,
      decisionCount: 0,
      botPhase: Math.random() * Math.PI * 2,
      muzzleFlash: 0
    };
  }

  function getState(world) {
    const dx = world.player.x - world.agent.x;
    const dy = world.player.y - world.agent.y;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    return RLAgent.stateKey(
      distance, angle,
      world.agent.health / world.agent.maxHealth,
      world.player.health / world.player.maxHealth,
      world.agent.cooldown <= 0
    );
  }

  function moveForAction(actionIndex) {
    return RLAgent.ACTIONS[actionIndex];
  }

  function updateTelemetry(world, action, reward, qValue) {
    const state = world
      ? world.agentPending ? world.agentPending.state : getState(world)
      : "—";
    $("currentState").textContent = state.replaceAll(":", " · ");
    $("currentAction").textContent = action ? action.label : "—";
    $("currentReward").textContent = Number.isFinite(reward) ? reward.toFixed(2) : "—";
    $("currentQ").textContent = Number.isFinite(qValue) ? qValue.toFixed(3) : "—";
  }

  function chooseAgentAction(world) {
    const state = getState(world);
    if (world.agentPending) {
      const update = RLAgent.updateQ(
        model, world.agentPending.state, world.agentPending.action,
        world.agentReward - 0.012, state, false
      );
      world.lastReward = world.agentReward - 0.012;
      world.lastQ = update.newValue;
      world.totalReward += world.lastReward;
      world.agentReward = 0;
    }
    const epsilon = world.mode === "training"
      ? RLAgent.epsilonForEpisode(model.episodes)
      : Math.max(RLAgent.MIN_EPSILON, RLAgent.epsilonForEpisode(model.episodes) * 0.12);
    const actionIndex = RLAgent.chooseAction(model, state, epsilon);
    const action = moveForAction(actionIndex);
    world.agent.moveX = action.move[0];
    world.agent.moveY = action.move[1];
    world.agent.wantsShoot = action.shoot;
    world.agentPending = { state, action: actionIndex };
    world.lastAction = actionIndex;
    world.decisionCount += 1;
    updateTelemetry(world, action, world.lastReward, world.lastQ);
  }

  function finishWorld(world, winner) {
    if (world.done) return;
    world.done = true;
    world.winner = winner;
    if (world.agentPending) {
      const terminalReward = world.agentReward + (winner === "agent" ? 6 : winner === "player" ? -6 : 0);
      const update = RLAgent.updateQ(
        model, world.agentPending.state, world.agentPending.action,
        terminalReward, null, true
      );
      world.lastReward = terminalReward;
      world.lastQ = update.newValue;
      world.totalReward += terminalReward;
      updateTelemetry(world, moveForAction(world.agentPending.action), terminalReward, update.newValue);
      world.agentPending = null;
    }
    if (world.mode === "training") {
      RLAgent.recordEpisode(model, winner === "agent" ? 1 : winner === "player" ? -1 : 0, world.totalReward);
      trainingRun.completed += 1;
      trainingRun.history.push(world.totalReward);
      refreshStats();
      const completed = trainingRun.completed;
      if (completed % 10 === 0 || completed >= trainingRun.target) persistModel();
      const progress = completed / trainingRun.target * 100;
      $("progressBar").style.width = `${progress}%`;
      $("progressLabel").textContent = `Episodio ${completed} de ${trainingRun.target} · ${world.style}`;
      setStatus(
        `Episodio ${completed}: ${winner === "agent" ? "victoria del agente" : winner === "player" ? "victoria del rival" : "empate"}. Retorno ${world.totalReward.toFixed(1)}.`,
        winner === "agent" ? "success" : ""
      );
    } else {
      RLAgent.recordEpisode(model, winner === "agent" ? 1 : winner === "player" ? -1 : 0, world.totalReward);
      const saved = persistModel();
      refreshStats();
      $("progressLabel").textContent = saved
        ? "El modelo guardó la experiencia de esta partida."
        : "La experiencia se aprendió en memoria, pero no se pudo guardar.";
      if (winner === "agent") setStatus("La IA ganó. Actualizó Q con el resultado de la partida.", "warning");
      else if (winner === "player") setStatus("¡Ganaste! El agente recibió una penalización y aprendió de la partida.", "success");
      else setStatus("Empate. El agente actualizó su política con el resultado.");
      if (!saved) setStatus("La partida se aprendió en memoria, pero el modelo no se pudo guardar en este navegador.", "warning");
    }
    renderWorld(world);
  }

  function clampFighter(fighter) {
    fighter.x = Math.max(fighter.radius + 12, Math.min(WIDTH - fighter.radius - 12, fighter.x));
    fighter.y = Math.max(fighter.radius + 12, Math.min(HEIGHT - fighter.radius - 12, fighter.y));
  }

  function moveFighter(fighter, moveX, moveY, speed) {
    const length = Math.hypot(moveX, moveY);
    if (length > 0) {
      fighter.vx = moveX / length * speed;
      fighter.vy = moveY / length * speed;
      fighter.x += fighter.vx * STEP;
      fighter.y += fighter.vy * STEP;
    } else {
      fighter.vx *= 0.78;
      fighter.vy *= 0.78;
      fighter.x += fighter.vx * STEP;
      fighter.y += fighter.vy * STEP;
    }
    clampFighter(fighter);
  }

  function simulatedOpponentAction(world) {
    const player = world.player;
    const agent = world.agent;
    const dx = agent.x - player.x;
    const dy = agent.y - player.y;
    const distance = Math.hypot(dx, dy) || 1;
    const nx = dx / distance, ny = dy / distance;
    const phase = world.botPhase + world.frame * 0.019;
    let moveX = 0, moveY = 0;
    if (world.style === "perseguidor") {
      moveX = nx;
      moveY = ny;
    } else if (world.style === "acoso") {
      moveX = distance < 200 ? -nx : Math.cos(phase) * 0.55 + nx * 0.35;
      moveY = distance < 200 ? -ny : Math.sin(phase) * 0.55 + ny * 0.35;
    } else {
      moveX = Math.cos(phase) * 0.85;
      moveY = Math.sin(phase) * 0.85;
    }
    player.moveX = moveX;
    player.moveY = moveY;
    player.aimX = nx;
    player.aimY = ny;
    player.wantsShoot = distance < 540 && Math.random() < 0.78;
  }

  function updatePlayerInput(world) {
    if (world.mode === "training") {
      if (world.frame % OPPONENT_FRAMES === 0) simulatedOpponentAction(world);
      return;
    }
    let moveX = (heldKeys.has("d") || heldKeys.has("arrowright") ? 1 : 0) -
      (heldKeys.has("a") || heldKeys.has("arrowleft") ? 1 : 0);
    let moveY = (heldKeys.has("s") || heldKeys.has("arrowdown") ? 1 : 0) -
      (heldKeys.has("w") || heldKeys.has("arrowup") ? 1 : 0);
    if (Math.hypot(input.touchMove.x, input.touchMove.y) > 0.08) {
      moveX = input.touchMove.x;
      moveY = input.touchMove.y;
    }
    world.player.moveX = moveX;
    world.player.moveY = moveY;
    const target = input.touchFire
      ? { x: world.agent.x, y: world.agent.y }
      : input.mouse;
    const dx = target.x - world.player.x;
    const dy = target.y - world.player.y;
    const distance = Math.hypot(dx, dy) || 1;
    world.player.aimX = dx / distance;
    world.player.aimY = dy / distance;
    world.player.wantsShoot = input.mouseDown || input.touchFire || heldKeys.has(" ");
  }

  function fire(fighter, world) {
    if (!fighter.wantsShoot || fighter.cooldown > 0) return;
    const aimLength = Math.hypot(fighter.aimX, fighter.aimY) || 1;
    const aimX = fighter.aimX / aimLength, aimY = fighter.aimY / aimLength;
    world.bullets.push({
      x: fighter.x + aimX * (fighter.radius + 5),
      y: fighter.y + aimY * (fighter.radius + 5),
      vx: aimX * BULLET_SPEED,
      vy: aimY * BULLET_SPEED,
      team: fighter.team,
      life: 1.8
    });
    fighter.cooldown = 0.38;
    world.muzzleFlash = 0.07;
  }

  function separateFighters(world) {
    const dx = world.agent.x - world.player.x;
    const dy = world.agent.y - world.player.y;
    const distance = Math.hypot(dx, dy) || 1;
    const minimum = world.agent.radius + world.player.radius + 2;
    if (distance >= minimum) return;
    const overlap = (minimum - distance) / 2;
    const nx = dx / distance, ny = dy / distance;
    world.agent.x += nx * overlap;
    world.agent.y += ny * overlap;
    world.player.x -= nx * overlap;
    world.player.y -= ny * overlap;
    clampFighter(world.agent);
    clampFighter(world.player);
  }

  function updateBullets(world) {
    const remaining = [];
    for (const bullet of world.bullets) {
      bullet.x += bullet.vx * STEP;
      bullet.y += bullet.vy * STEP;
      bullet.life -= STEP;
      const target = bullet.team === "agent" ? world.player : world.agent;
      const dx = target.x - bullet.x, dy = target.y - bullet.y;
      if (dx * dx + dy * dy <= (target.radius + 4) ** 2) {
        target.health = Math.max(0, target.health - 12);
        if (bullet.team === "agent") world.agentReward += 0.85;
        else world.agentReward -= 0.95;
        continue;
      }
      if (bullet.life > 0 && bullet.x > -10 && bullet.x < WIDTH + 10 &&
          bullet.y > -10 && bullet.y < HEIGHT + 10) remaining.push(bullet);
    }
    world.bullets = remaining;
  }

  function advanceFrame(world) {
    if (world.done) return;
    if (world.frame % DECISION_FRAMES === 0) chooseAgentAction(world);
    updatePlayerInput(world);

    const agent = world.agent, player = world.player;
    moveFighter(agent, agent.moveX, agent.moveY, AGENT_SPEED);
    moveFighter(player, player.moveX, player.moveY, HUMAN_SPEED);
    separateFighters(world);
    agent.cooldown = Math.max(0, agent.cooldown - STEP);
    player.cooldown = Math.max(0, player.cooldown - STEP);
    fire(agent, world);
    fire(player, world);
    updateBullets(world);
    world.agentReward -= 0.0005;
    world.time += STEP;
    world.frame += 1;
    world.muzzleFlash = Math.max(0, world.muzzleFlash - STEP);

    if (agent.health <= 0) finishWorld(world, "player");
    else if (player.health <= 0) finishWorld(world, "agent");
    else if (world.time >= MAX_SECONDS) {
      const winner = agent.health === player.health ? "draw" :
        agent.health > player.health ? "agent" : "player";
      finishWorld(world, winner);
    }
  }

  function drawHealthBar(fighter) {
    const width = 54, height = 5, x = fighter.x - width / 2, y = fighter.y - 31;
    ctx.fillStyle = "#0a1119";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = fighter.team === "agent" ? "#54e6d2" : "#ff9a64";
    ctx.fillRect(x, y, width * fighter.health / fighter.maxHealth, height);
  }

  function drawFighter(fighter, isAgent) {
    const color = isAgent ? "#54e6d2" : "#ff9a64";
    ctx.save();
    ctx.shadowColor = `${color}66`;
    ctx.shadowBlur = 20;
    ctx.fillStyle = `${color}22`;
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, fighter.radius + 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, fighter.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#eaf7ffcc";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, fighter.radius - 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#f4fbff";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(fighter.x, fighter.y);
    ctx.lineTo(fighter.x + fighter.aimX * 25, fighter.y + fighter.aimY * 25);
    ctx.stroke();
    ctx.restore();
    drawHealthBar(fighter);
    ctx.fillStyle = "#c9d8e6";
    ctx.font = "11px 'DM Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(isAgent ? "AGENTE" : worldLabel(fighter.team), fighter.x, fighter.y - 40);
  }

  function worldLabel(team) {
    return team === "agent" ? "IA" : currentWorld && currentWorld.mode === "training" ? "RIVAL" : "TÚ";
  }

  function renderWorld(world) {
    if (!world) {
      ctx.clearRect(0, 0, displayWidth, displayHeight);
      return;
    }
    ctx.setTransform(viewScale, 0, 0, viewScale, viewOffsetX, viewOffsetY);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "#0a1119";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.strokeStyle = "#172534";
    ctx.lineWidth = 1;
    for (let x = 30; x < WIDTH; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, HEIGHT); ctx.stroke();
    }
    for (let y = 30; y < HEIGHT; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WIDTH, y); ctx.stroke();
    }
    ctx.strokeStyle = "#25394a";
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, WIDTH - 24, HEIGHT - 24);

    for (const bullet of world.bullets) {
      ctx.fillStyle = bullet.team === "agent" ? "#9affed" : "#ffd0a4";
      ctx.shadowColor = bullet.team === "agent" ? "#54e6d2" : "#ff9a64";
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.arc(bullet.x, bullet.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    drawFighter(world.player, false);
    drawFighter(world.agent, true);

    ctx.fillStyle = "#91a4b8";
    ctx.font = "12px 'DM Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`TIEMPO  ${Math.max(0, MAX_SECONDS - world.time).toFixed(1)}s`, 25, 34);
    if (world.done) {
      ctx.fillStyle = "#08111bbd";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.textAlign = "center";
      ctx.fillStyle = world.winner === "player" ? "#ffb17e" : "#6ce9d5";
      ctx.font = "700 30px 'Space Grotesk', sans-serif";
      ctx.fillText(world.winner === "player" ? "VICTORIA" :
        world.winner === "agent" ? "VICTORIA DEL AGENTE" : "EMPATE", WIDTH / 2, HEIGHT / 2 - 8);
      ctx.fillStyle = "#c3d0dd";
      ctx.font = "14px 'DM Mono', monospace";
      ctx.fillText(`Retorno del agente: ${world.totalReward.toFixed(2)}`, WIDTH / 2, HEIGHT / 2 + 22);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = window.devicePixelRatio || 1;
    displayWidth = rect.width;
    displayHeight = rect.height;
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    viewScale = Math.min(rect.width / WIDTH, rect.height / HEIGHT) * ratio;
    viewOffsetX = (rect.width * ratio - WIDTH * viewScale) / 2;
    viewOffsetY = (rect.height * ratio - HEIGHT * viewScale) / 2;
    if (currentWorld) renderWorld(currentWorld);
    drawChart();
  }

  function drawChart() {
    const rect = chart.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = window.devicePixelRatio || 1;
    chart.width = Math.round(rect.width * ratio);
    chart.height = Math.round(rect.height * ratio);
    chartContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    chartContext.clearRect(0, 0, rect.width, rect.height);
    const values = model.returns;
    if (!values.length) return;
    const left = 5, right = rect.width - 4, top = 7, bottom = rect.height - 7;
    const min = Math.min(-8, ...values), max = Math.max(8, ...values);
    chartContext.strokeStyle = "#263748";
    chartContext.lineWidth = 1;
    chartContext.beginPath();
    chartContext.moveTo(left, (top + bottom) / 2);
    chartContext.lineTo(right, (top + bottom) / 2);
    chartContext.stroke();
    chartContext.beginPath();
    chartContext.strokeStyle = "#54e6d2";
    chartContext.lineWidth = 1.7;
    values.forEach((value, index) => {
      const x = left + index / Math.max(1, values.length - 1) * (right - left);
      const y = bottom - (value - min) / Math.max(1, max - min) * (bottom - top);
      if (index === 0) chartContext.moveTo(x, y);
      else chartContext.lineTo(x, y);
    });
    chartContext.stroke();
    $("lastReturn").textContent = `último ${values[values.length - 1].toFixed(1)}`;
    chartContext.setTransform(1, 0, 0, 1, 0, 0);
  }

  function setScene(mode) {
    $("canvasMessage").hidden = true;
    $("modeBadge").textContent = mode === "training" ? "ENTRENAMIENTO" : "DUELO";
    $("arenaTitle").textContent = mode === "training" ? "Entrenamiento de la IA" : "Tú contra el agente";
    $("arenaSubtitle").textContent = mode === "training"
      ? "Mira una muestra de los episodios que actualizan su política."
      : "Derrota al agente; aprenderá de esta partida y guardará el resultado.";
    $("legendOpponent").textContent = mode === "training" ? "Rival simulado" : "Tú";
    $("legendHint").textContent = mode === "training"
      ? "En entrenamiento, ambos combatientes son simulados."
      : "Tu partida también actualiza la política del agente.";
    $("keyHints").hidden = mode === "training";
    $("liveIndicator").style.background = mode === "training" ? "var(--cyan)" : "var(--orange)";
  }

  function beginTrainingEpisode(index) {
    const styles = ["perseguidor", "acoso", "orbital"];
    const style = styles[index % styles.length];
    currentWorld = createWorld("training", style);
    $("canvasMessage").hidden = true;
    setScene("training");
    $("learningState").textContent = "POLÍTICA EN ACTUALIZACIÓN";
    $("learningState").classList.add("active");
    $("progressLabel").textContent = `Preparando episodio ${index + 1} · ${style}`;
    return currentWorld;
  }

  function finishTraining() {
    if (trainingTimeout !== null) window.clearTimeout(trainingTimeout);
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    trainingTimeout = null;
    animationFrame = null;
    const run = trainingRun;
    trainingRun = null;
    setTrainingUi(false);
    const saved = persistModel();
    refreshStats();
    $("progressBar").style.width = "100%";
    $("progressLabel").textContent = `Entrenamiento terminado · ${run.completed} episodios procesados`;
    currentWorld = null;
    $("canvasMessage").hidden = false;
    $("canvasMessage").innerHTML = "<span class=\"message-icon\">✓</span><strong>Política lista</strong><span>Inicia un duelo para probar lo que aprendió.</span>";
    renderWorld(null);
    setStatus(saved
      ? `Entrenamiento terminado: ${run.completed} episodios. El modelo quedó guardado en este navegador; ya puedes jugar contra la IA.`
      : `Entrenamiento terminado: ${run.completed} episodios. El modelo está disponible en esta página, pero no se pudo guardar en el navegador.`,
    saved ? "success" : "warning");
  }

  function stopTraining() {
    if (!trainingRun) return;
    if (trainingTimeout !== null) window.clearTimeout(trainingTimeout);
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    trainingTimeout = null;
    animationFrame = null;
    const completed = trainingRun.completed;
    trainingRun = null;
    setTrainingUi(false);
    refreshStats();
    $("progressLabel").textContent = `Detenido · ${completed} episodios guardados`;
    if (currentWorld && !currentWorld.done) currentWorld.done = true;
    persistModel();
    currentWorld = null;
    $("canvasMessage").hidden = false;
    $("canvasMessage").innerHTML = "<span class=\"message-icon\">Ⅱ</span><strong>Entrenamiento detenido</strong><span>El progreso de los episodios completados se conservó.</span>";
    renderWorld(null);
    setStatus(`Entrenamiento detenido tras ${completed} episodios. Lo aprendido se conservó.`, "warning");
  }

  // trainingStep ejecuta episodios completos: simulación rápida o muestra animada del mismo Q-learning.
  function trainingStep() {
    if (!trainingRun) return;
    const run = trainingRun;
    if (run.completed >= run.target) {
      finishTraining();
      return;
    }
    if (run.visibleWorld) {
      const world = run.visibleWorld;
      for (let frame = 0; frame < run.framesPerPaint && !world.done; frame += 1) advanceFrame(world);
      renderWorld(world);
      if (world.done) {
        run.visibleWorld = null;
        trainingTimeout = window.setTimeout(trainingStep, 80);
      } else {
        animationFrame = window.requestAnimationFrame(trainingStep);
      }
      return;
    }

    let batch = 0;
    while (trainingRun && run.completed < run.target && batch < 8) {
      const index = run.completed;
      const show = index === 0 || (index + 1) % run.sampleEvery === 0 || index === run.target - 1;
      if (show) {
        run.visibleWorld = beginTrainingEpisode(index);
        run.framesPerPaint = Math.max(1, Math.round(Number($("trainingSpeed").value)));
        animationFrame = window.requestAnimationFrame(trainingStep);
        return;
      }
      const world = beginTrainingEpisode(index);
      while (!world.done) advanceFrame(world);
      $("progressBar").style.width = `${run.completed / run.target * 100}%`;
      $("progressLabel").textContent = `Entrenamiento · ${run.completed} de ${run.target} episodios`;
      batch += 1;
    }
    if (trainingRun) trainingTimeout = window.setTimeout(trainingStep, 0);
  }

  function startTraining() {
    const target = Number($("episodeCount").value);
    if (!Number.isInteger(target) || target < 50 || target > MAX_EPISODES) {
      setStatus(`Elige entre 50 y ${MAX_EPISODES.toLocaleString("es")} episodios.`, "warning");
      $("episodeCount").focus();
      return;
    }
    stopMatchLoop();
    trainingRun = {
      target,
      completed: 0,
      history: [],
      sampleEvery: Math.max(12, Math.ceil(target / 6)),
      visibleWorld: null,
      framesPerPaint: 6
    };
    currentWorld = null;
    setTrainingUi(true);
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = `Preparando entrenamiento · 0 de ${target} episodios`;
    setStatus("Entrenamiento iniciado. Las rondas de demostración se ven en la arena; las demás se simulan aceleradas.");
    trainingStep();
  }

  function startDuel() {
    if (trainingRun || model.episodes === 0) return;
    stopMatchLoop();
    currentWorld = createWorld("match");
    setScene("match");
    setStatus("¡A combatir! El agente elige una acción cada pocos instantes y aprenderá del resultado.");
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = "Partida contra la política aprendida.";
    lastFrameTime = 0;
    animationFrame = window.requestAnimationFrame(matchLoop);
  }

  function stopMatchLoop() {
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    animationFrame = null;
    lastFrameTime = 0;
  }

  function matchLoop(timestamp) {
    if (!currentWorld || currentWorld.mode !== "match") return;
    if (lastFrameTime === 0) lastFrameTime = timestamp;
    const elapsed = Math.min(0.05, (timestamp - lastFrameTime) / 1000);
    lastFrameTime = timestamp;
    matchLoop.accumulator = (matchLoop.accumulator || 0) + elapsed;
    while (matchLoop.accumulator >= STEP && currentWorld && !currentWorld.done) {
      advanceFrame(currentWorld);
      matchLoop.accumulator -= STEP;
    }
    renderWorld(currentWorld);
    if (!currentWorld.done) animationFrame = window.requestAnimationFrame(matchLoop);
    else animationFrame = null;
  }

  function resetModel() {
    if (trainingRun) stopTraining();
    stopMatchLoop();
    try {
      localStorage.removeItem(MODEL_KEY);
    } catch (error) {
      setStatus(`No se pudo borrar el modelo guardado: ${error.message}`, "error");
      return;
    }
    model = RLAgent.createModel();
    currentWorld = null;
    setTrainingUi(false);
    refreshStats();
    updateTelemetry(null, null, NaN, NaN);
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = "Configura episodios y pulsa Entrenar.";
    $("canvasMessage").hidden = false;
    $("canvasMessage").innerHTML = "<span class=\"message-icon\">◎</span><strong>La arena está lista</strong><span>Entrena al agente para desbloquear el duelo.</span>";
    setScene("training");
    renderWorld(null);
    setStatus("La tabla Q y el progreso guardado se reiniciaron.");
    $("resetButton").textContent = "↻ Reiniciar arena";
  }

  function worldPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return {
      x: (clientX - rect.left) * ratio,
      y: (clientY - rect.top) * ratio
    };
  }

  function updateAim(event) {
    if (!currentWorld || currentWorld.mode !== "match" || event.pointerType !== "mouse") return;
    const point = worldPoint(event.clientX, event.clientY);
    input.mouse.x = (point.x - viewOffsetX) / viewScale;
    input.mouse.y = (point.y - viewOffsetY) / viewScale;
  }

  function bindInput() {
    document.addEventListener("keydown", (event) => {
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
        if (!event.target.matches("input,select,textarea")) event.preventDefault();
        heldKeys.add(key);
      }
    });
    document.addEventListener("keyup", (event) => heldKeys.delete(event.key.toLowerCase()));
    window.addEventListener("blur", () => {
      heldKeys.clear();
      input.mouseDown = false;
      input.touchFire = false;
      input.touchMove = { x: 0, y: 0 };
    });
    canvas.addEventListener("pointermove", updateAim);
    canvas.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button === 0) input.mouseDown = true;
    });
    window.addEventListener("pointerup", (event) => {
      if (event.pointerType === "mouse") input.mouseDown = false;
    });

    const stick = $("touchStick");
    const knob = $("stickKnob");
    let stickPointer = null;
    stick.addEventListener("pointerdown", (event) => {
      stickPointer = event.pointerId;
      stick.setPointerCapture(event.pointerId);
      updateStick(event);
    });
    stick.addEventListener("pointermove", (event) => {
      if (event.pointerId === stickPointer) updateStick(event);
    });
    const releaseStick = (event) => {
      if (event.pointerId !== stickPointer) return;
      stickPointer = null;
      input.touchMove = { x: 0, y: 0 };
      knob.style.transform = "translate(0, 0)";
    };
    stick.addEventListener("pointerup", releaseStick);
    stick.addEventListener("pointercancel", releaseStick);
    function updateStick(event) {
      const rect = stick.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      const limit = rect.width * 0.34;
      const distance = Math.hypot(dx, dy) || 1;
      const ratio = Math.min(1, limit / distance);
      input.touchMove = { x: dx * ratio / limit, y: dy * ratio / limit };
      knob.style.transform = `translate(${dx * ratio}px, ${dy * ratio}px)`;
    }

    const fireButton = $("touchFire");
    fireButton.addEventListener("pointerdown", (event) => {
      input.touchFire = true;
      fireButton.setPointerCapture(event.pointerId);
    });
    fireButton.addEventListener("pointerup", () => { input.touchFire = false; });
    fireButton.addEventListener("pointercancel", () => { input.touchFire = false; });
  }

  function initialize() {
    loadModel();
    setTrainingUi(false);
    refreshStats();
    bindInput();
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    $("trainButton").addEventListener("click", startTraining);
    $("stopButton").addEventListener("click", stopTraining);
    $("duelButton").addEventListener("click", startDuel);
    $("resetButton").addEventListener("click", resetModel);
    setScene("training");
    if (model.episodes > 0) {
      $("canvasMessage").innerHTML = "<span class=\"message-icon\">◈</span><strong>Política cargada</strong><span>El agente recordó su entrenamiento en este navegador.</span>";
      $("progressLabel").textContent = "Modelo local cargado. Puedes iniciar un duelo o seguir entrenándolo.";
      setStatus(`Modelo cargado: ${model.episodes} episodios y ${model.q.size} estados en la tabla Q.`, "success");
    }
  }

  initialize();
})();
