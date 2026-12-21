import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Load and evaluate the exact CORE_SIM block directly from /Scrapjaw.html
// so tests verify the exact shipped self-contained file with zero drift!
function loadCoreSim() {
  const htmlPath = path.resolve(process.cwd(), 'Scrapjaw.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const startMarker = '/* === CORE_SIM_START === */';
  const endMarker = '/* === CORE_SIM_END === */';
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'CORE_SIM markers must exist in Scrapjaw.html');

  const coreCode = html.slice(startIdx, endIdx + endMarker.length);
  const factory = new Function(`
    'use strict';
    ${coreCode}
    return {
      WORLD_SIZE, GRID_N, CELL_SIZE, COARSE_N,
      SPACE_MAPS, AIRCRAFT_CATALOG,
      CELL_DECK, CELL_SLAG, CELL_TOWER, CELL_BATTERY, CELL_HANGAR,
      CELL_DOME, CELL_FURNACE, CELL_CRANE_LEG, CELL_CRANE_BRIDGE,
      VIEW_CHASE, VIEW_COCKPIT, VIEW_OVERHEAD, VIEW_NAMES,
      wrapWorld, wrapDelta, wrapGrid,
      isCraneBeamSolid, generateStationWorld, queryCell,
      checkWorldPointSolid, raycastWorldSegment, createRng,
      createSimulation, applyAircraftStats, triggerPlayerEject,
      triggerBarrelRoll, triggerEvade, launchMissile, deployFlares,
      setCameraView, cycleCameraView, stepSimulation
    };
  `);
  return factory();
}

const core = loadCoreSim();
const world = core.generateStationWorld(1337);

test('Sky Burner HTML is self-contained, disables mouse steering, supports LMB fire & RMB missile, and includes Main Menu + Mobile Joystick + 3 Maps', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');
  assert.doesNotMatch(html, /https?:\/\//i, 'No external http/https URLs allowed');
  assert.doesNotMatch(html, /three(\.min)?\.js/i, 'No Three.js allowed');
  assert.doesNotMatch(html, /addEventListener\(['"]mousemove['"]/, 'Mouse flight steering must stay disabled');
  assert.match(html, /<title>Sky Burner/, 'Title must be rebranded to Sky Burner');
  assert.match(html, /SKY BURNER/, 'Logo and branding must use SKY BURNER');
  assert.match(html, /e\.button === 0[\s\S]*lmbFireDown = true/, 'Left-click must fire guns');
  assert.match(html, /e\.button === 2[\s\S]*pendingMissile = true/, 'Right-click must launch homing missile');
  assert.match(html, /code === 'KeyG'[\s\S]*pendingMissile = true/, 'G key must launch homing missile');
  assert.match(html, /#version 300 es/, 'Must use GLSL ES 3.0');
  assert.match(html, /webgl2/, 'Must use WebGL 2');
  assert.match(html, /AudioContext|webkitAudioContext/, 'Must use Web Audio API');
  assert.match(html, /new Worker/, 'Must generate world in Web Worker');
  assert.match(html, /data-testid="mobile-joystick"/, 'Must include Mobile Virtual Joystick');
  assert.match(html, /NEW GAME/, 'Must include New Game menu button');
  assert.match(html, /CONTINUE/, 'Must include Continue menu button');
  assert.match(html, /SETTINGS/, 'Must include Settings menu button');
  assert.match(html, /HELP/, 'Must include Help menu button');
  assert.match(html, /EXIT/, 'Must include Exit menu button');
  assert.equal(core.SPACE_MAPS.length, 3, 'Must define 3 intergalactic space maps');
});

test('All 3 intergalactic space maps generate distinct valid 6,144m station worlds', () => {
  assert.equal(core.WORLD_SIZE, 6144);
  const hashes = new Set<number>();
  for (let m = 0; m < 3; m++) {
    const w = m === 0 ? world : core.generateStationWorld(core.SPACE_MAPS[m].seed);
    assert.equal(w.heightData.length, 512 * 512 * 4);
    assert.equal(w.metaData.length, 512 * 512 * 4);
    let sum = 0;
    for (let i = 0; i < 4000; i += 7) sum = (sum * 31 + w.heightData[i]) >>> 0;
    hashes.add(sum);
  }
  assert.equal(hashes.size, 3, 'Each of the 3 galactic maps must have distinct generated layouts');
});

test('Aircraft Carrier catapult launch sequence accelerates off flight deck and hands control cleanly', () => {
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: true, seed: 42 });
  assert.equal(sim.fighter.launching, true, 'New game must begin on Aircraft Carrier catapult');
  assert.ok(Math.abs(sim.fighter.y - (sim.carrier.deckY + 3.0)) < 0.1, 'Fighter must start on carrier flight deck');
  const startZ = sim.fighter.z;

  for (let i = 0; i < 120; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.equal(sim.fighter.launching, false, 'Catapult launch must finish after ~1.85s');
  assert.ok(sim.fighter.speed > 130, `Fighter must clear carrier at high launch speed, got ${sim.fighter.speed}`);
  assert.ok(core.wrapDelta(sim.fighter.z, startZ) > 90, 'Fighter must launch forward down carrier deck');
});

test('A/D pure roll without turning + camera horizon lock, inverted W/S pitch, spinning roll evade, gun vibration & long Afterburner', () => {
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 55 });
  sim.fighter.y = 120; // high clear air so trench assist doesn't touch yaw
  const initYaw = sim.fighter.yaw;

  // 1. Roll right with D (swingX = +1) for ~0.62s (~90 degrees clockwise = negative bank)
  for (let i = 0; i < 38; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 1, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  const bankedAngle = sim.fighter.bank;
  assert.ok(bankedAngle < -1.2, `D must roll aircraft clockwise right (negative bank), got bank=${bankedAngle}`);
  assert.ok(Math.abs(sim.fighter.yaw - initYaw) < 0.001, `D must NOT turn/yaw the aircraft! initYaw=${initYaw}, yaw=${sim.fighter.yaw}`);
  assert.ok(Math.abs(sim.fighter.swingVel) < 0.01, `D must NOT slide laterally! swingVel=${sim.fighter.swingVel}`);

  // Verify Chase Camera is locked 1:1 to aircraft roll horizon (upY matches cos(bank))!
  const expectedUpY = Math.cos(sim.fighter.bank);
  assert.ok(Math.abs(sim.camera.upY - expectedUpY) < 0.05,
    `Chase camera must lock to aircraft roll horizon! expected upY=${expectedUpY.toFixed(3)}, got ${sim.camera.upY.toFixed(3)}`);

  // Release all keys — aircraft & camera MUST preserve rolled angle (no auto-leveling!)
  for (let i = 0; i < 60; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.ok(Math.abs(sim.fighter.bank - bankedAngle) < 0.25 && sim.fighter.bank < -1.2,
    `Fighter must hold rolled attitude after releasing D, got bank=${sim.fighter.bank}`);
  assert.ok(Math.abs(sim.camera.upY - Math.cos(sim.fighter.bank)) < 0.05,
    'Camera must stay locked to held roll attitude');

  // Roll back upright to 0 and place in clear air before testing upright W/S pitch hold
  sim.fighter.y = 180;
  sim.fighter.pitch = 0;
  sim.fighter.targetPitch = 0;
  sim.fighter.bank = 0;
  sim.fighter.targetBank = 0;

  // 2. Inverted Pitch + Persistent Pitch Hold (Does NOT auto-level back to flat horizon!)
  // W (pitchY = +1) noses DOWN (negative pitch), S (pitchY = -1) noses UP (positive pitch)
  for (let i = 0; i < 28; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 1, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  const divePitch = sim.fighter.pitch;
  assert.ok(divePitch < -0.35, `W (pitchY=+1) must pitch nose DOWN (negative), got ${divePitch}`);
  // Release W — pitch MUST stay pitched down without auto-leveling!
  for (let i = 0; i < 40; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.ok(sim.fighter.pitch < -0.35, `Pitch must hold dive angle after releasing W (no auto-level!), got ${sim.fighter.pitch}`);

  // Pull up with S (pitchY = -1) and hold climb into high altitude (> 320m!)
  for (let i = 0; i < 65; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: -1, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  const climbPitch = sim.fighter.pitch;
  assert.ok(climbPitch > 0.45, `S (pitchY=-1) must pitch nose UP (positive), got ${climbPitch}`);
  // Release S and cruise hands-free for 4 seconds — must maintain nose-up climb well above 320m!
  for (let i = 0; i < 240; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.ok(sim.fighter.pitch > 0.45, `Pitch must hold climb angle after releasing S (no auto-level!), got ${sim.fighter.pitch}`);
  assert.ok(sim.fighter.y > 320, `High-altitude ceiling must allow climbing well above 320m, got y=${sim.fighter.y}`);

  // 3. Evade (A 2x / D 2x) performs full 360-degree spinning roll!
  let maxEvadeSpin = 0;
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 1, missile: false });
  for (let i = 0; i < 28; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
    maxEvadeSpin = Math.max(maxEvadeSpin, Math.abs(sim.fighter.evadeRollAnim));
  }
  assert.ok(maxEvadeSpin > 4.5, `Evade must execute spinning roll animation, maxEvadeSpin=${maxEvadeSpin}`);

  // 4. Gun fire triggers tactile vibration + slower gun heat buildup (>= 3.0s continuous fire before overheat)!
  const simHeat = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 57 });
  core.stepSimulation(simHeat, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: true, roll: false, evadeDir: 0, missile: false });
  assert.ok(simHeat.fighter.gunVib > 0.4, `Gun fire must trigger strong gunVib, got ${simHeat.fighter.gunVib}`);
  assert.ok(Math.hypot(simHeat.camera.shakeX, simHeat.camera.shakeY) > 0.05, 'Gun fire must shake camera');

  let fireSecondsUntilOverheat = 0;
  for (let i = 0; i < 360; i++) {
    core.stepSimulation(simHeat, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: true, roll: false, evadeDir: 0, missile: false });
    if (!simHeat.fighter.overheated) fireSecondsUntilOverheat += 1 / 60;
    else break;
  }
  assert.equal(simHeat.fighter.overheated, true, 'Sustained firing must eventually trigger overheat lock');
  assert.ok(fireSecondsUntilOverheat >= 3.2, `Gun heat must build slowly (>= 3.2s continuous fire), got ${fireSecondsUntilOverheat.toFixed(2)}s`);
  // Release fire and verify brisk cooling unlocks guns
  for (let i = 0; i < 200; i++) {
    core.stepSimulation(simHeat, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.equal(simHeat.fighter.overheated, false, 'Overheated guns must cool and unlock cleanly');

  // 5. Long-duration Afterburner lasts ~10 seconds continuously, locks briefly on empty, and recharges cleanly!
  const simAB = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 56 });
  let boostSeconds = 0;
  let sawAbLocked = false;
  for (let i = 0; i < 10.2 * 60; i++) {
    core.stepSimulation(simAB, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: true, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
    if (simAB.fighter.boosting) boostSeconds += 1 / 60;
    if (simAB.fighter.abLocked) sawAbLocked = true;
  }
  assert.ok(boostSeconds >= 9.5, `Afterburner must sustain >= 9.5 seconds continuous burn, got ${boostSeconds.toFixed(2)}s`);
  assert.equal(sawAbLocked, true, 'Depleted afterburner should briefly lock until recharged');
  for (let i = 0; i < 180; i++) {
    core.stepSimulation(simAB, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.equal(simAB.fighter.abLocked, false, 'Afterburner must recharge and unlock cleanly');
  assert.ok(simAB.fighter.abFuel > 40, 'Afterburner fuel must recharge when off');
});

test('G / RMB Homing Missile drops downward first, then ignites and chases enemy into falling crash animation', () => {
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 88 });
  sim.fighter.y = 120;
  // Place enemy directly ahead at medium range & dogfight altitude
  const en = sim.enemies[0];
  en.kind = 'wasp';
  en.hp = 3;
  en.crashing = false;
  en.x = sim.fighter.x;
  en.y = sim.fighter.y + 8;
  en.z = core.wrapWorld(sim.fighter.z + 150);
  en.yaw = 0;
  en.pitch = 0;
  sim.fighter.yaw = 0;
  sim.fighter.pitch = 0;

  // Launch missile!
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: true });
  assert.equal(sim.missilesFired, 1, 'Missile launch counter must increment');
  assert.equal(sim.missiles.length, 1, 'Active missile must spawn');
  const ms = sim.missiles[0];
  assert.equal(ms.phase, 'drop', 'Missile must begin in downward drop phase');
  const spawnY = ms.y;

  // Step 0.20s — missile must drop downward before igniting!
  for (let i = 0; i < 12; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  }
  assert.ok(ms.y < spawnY - 2.0, `Missile must drop downward during launch phase (spawnY=${spawnY}, y=${ms.y})`);

  // Step further — missile ignites into 'homing', accelerates, hits enemy, and sends enemy into crashing fall!
  let sawHoming = false;
  let sawEnemyCrashing = false;
  let enemyStartCrashY = 0;
  let enemyLowestCrashY = 9999;

  for (let i = 0; i < 180; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
    if (sim.missiles.length > 0 && sim.missiles[0].phase === 'homing') sawHoming = true;
    if (en.crashing) {
      if (!sawEnemyCrashing) enemyStartCrashY = en.y;
      sawEnemyCrashing = true;
      enemyLowestCrashY = Math.min(enemyLowestCrashY, en.y);
    }
  }
  assert.equal(sawHoming, true, 'Missile must transition from drop phase to homing ignition');
  assert.equal(sawEnemyCrashing, true, 'Destroyed enemy aircraft must enter falling crash animation');
  assert.ok(enemyLowestCrashY < enemyStartCrashY - 12, `Crashing enemy aircraft must visibly plummet downward (start=${enemyStartCrashY}, lowest=${enemyLowestCrashY})`);
  assert.ok(sim.enemyKills >= 1, 'Enemy kill counter must increment on missile kill');
});

test('Destroyed player ejects with parachute and is caught mid-air by a replacement aircraft without restarting', () => {
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 123 });
  sim.fighter.y = 140;
  sim.fighter.hull = 1;
  sim.fighter.invulnTimer = 0;
  sim.scrap = 420;

  // Direct enemy plasma strike reduces hull to 0 -> triggers 3D Pilot Eject + mid-air rescue!
  sim.enemyBolts.push({ x: sim.fighter.x, y: sim.fighter.y, z: sim.fighter.z, vx: 0, vy: 0, vz: 0, life: 1, kind: 'boar' });
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false });
  assert.equal(sim.mode, 'ejecting', 'Player with 0 hull must immediately enter 3D pilot eject sequence');
  assert.ok(sim.wreck && sim.ejectPilot && sim.rescueJet, 'Eject must spawn burning wreck, ejecting pilot, and inbound rescue jet');
  const wreckStartY = sim.wreck.y;
  const pilotStartY = sim.ejectPilot.y;

  let sawChuteOpen = false;
  let sawPilotRocketUp = false;
  let sawWreckPlummet = false;
  let resumedPlaying = false;

  for (let i = 0; i < 220; i++) {
    core.stepSimulation(sim, 1 / 60, null);
    if (sim.ejectPilot && sim.ejectPilot.y > pilotStartY + 10) sawPilotRocketUp = true;
    if (sim.ejectPilot && sim.ejectPilot.chuteOpen > 0.5) sawChuteOpen = true;
    if (sim.wreck && sim.wreck.y < wreckStartY - 12) sawWreckPlummet = true;
    if (sim.mode === 'playing') {
      resumedPlaying = true;
      break;
    }
  }
  assert.equal(sawPilotRocketUp, true, 'Eject seat must rocket pilot upward clear of burning jet');
  assert.equal(sawChuteOpen, true, 'Pilot parachute must deploy during eject sequence');
  assert.equal(sawWreckPlummet, true, 'Burning aircraft wreck must fall downward');
  assert.equal(resumedPlaying, true, 'Replacement aircraft must catch pilot mid-air and resume playing directly');
  assert.equal(sim.fighter.launching, false, 'Mid-air rescue must NOT restart from carrier deck');
  assert.equal(sim.fighter.hull, sim.fighter.maxHull, 'Replacement aircraft must restore full hull');
  assert.equal(sim.scrap, 420, 'Mid-air rescue must preserve accumulated scrap score');
  assert.equal(sim.ejectCount, 1, 'Eject counter must increment');
});

test('10 minutes (600s / 36,000 ticks) of simulated random input including carrier launch, missiles, bank, evade & crashes: zero NaNs', () => {
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: true, seed: 2026 });
  const rng = core.createRng(888888);

  let curInput = { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false };
  let rollsTriggered = 0;
  let evadesTriggered = 0;
  let missilesAttempted = 0;
  let viewsVisited = new Set<number>([sim.camera.targetView]);

  const totalTicks = 600 * 60;
  for (let tick = 0; tick < totalTicks; tick++) {
    if (sim.mode === 'gameover') {
      sim.fighter.hull = sim.fighter.maxHull;
      sim.fighter.y = 110;
      sim.fighter.pitch = 0;
      sim.fighter.bank = 0;
      sim.fighter.targetBank = 0;
      sim.mode = 'playing';
    }
    if (tick % 24 === 0) {
      const doBoost = rng() > 0.52;
      const doBrake = !doBoost && rng() > 0.72;
      const ev = rng() > 0.88 ? (rng() > 0.5 ? 1 : -1) : 0;
      const fireMsl = rng() > 0.88;
      curInput = {
        turnX: (rng() * 2 - 1),
        swingX: (rng() * 2 - 1),
        pitchY: (rng() * 2 - 1),
        boost: doBoost,
        brake: doBrake,
        fire: rng() > 0.35,
        roll: rng() > 0.86,
        evadeDir: ev,
        missile: fireMsl
      };
      if (curInput.roll) rollsTriggered++;
      if (ev !== 0) evadesTriggered++;
      if (fireMsl) missilesAttempted++;
      if (rng() > 0.88) {
        core.cycleCameraView(sim);
        viewsVisited.add(sim.camera.targetView);
      }
    } else {
      curInput.roll = false;
      curInput.evadeDir = 0;
      curInput.missile = false;
    }

    core.stepSimulation(sim, 1 / 60, curInput);

    const f = sim.fighter;
    const cam = sim.camera;
    assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.z), `Finite pos at tick ${tick}`);
    assert.ok(Number.isFinite(cam.x) && Number.isFinite(cam.y) && Number.isFinite(cam.z), `Finite cam at tick ${tick}`);
    assert.ok(Number.isFinite(f.bank) && Number.isFinite(f.targetBank), 'Finite bank angles');
    assert.ok(f.heat >= 0 && f.heat <= 8.0001, `Heat bounded [0, 8], got ${f.heat}`);
    assert.ok(f.abFuel >= 0 && f.abFuel <= 100.0001, `AB fuel bounded [0, 100], got ${f.abFuel}`);
    assert.ok(f.x >= 0 && f.x < core.WORLD_SIZE && f.z >= 0 && f.z < core.WORLD_SIZE, 'Coords wrapped cleanly in 6144m');

    if (sim.mode === 'playing') {
      const cell = core.queryCell(world, f.x, f.z);
      assert.ok(f.y >= cell.deckH + 4.0, `Fighter clipped deck at tick ${tick}: y=${f.y}, deckH=${cell.deckH}`);
    }
  }

  assert.ok(sim.time >= 599.9, `Expected >= 600s simulated time, got ${sim.time}`);
  assert.equal(viewsVisited.size, 3, 'Must exercise all 3 camera views');
  assert.ok(rollsTriggered > 50, 'Must execute dozens of barrel rolls');
  assert.ok(evadesTriggered > 50, 'Must execute dozens of spinning roll evades');
  assert.ok(sim.missilesFired > 30, `Must launch dozens of homing missiles, fired=${sim.missilesFired}`);
  assert.ok(sim.shotsFired > 500, 'Must fire hundreds of paired bursts');
  assert.ok(sim.particles.length <= 260, 'Particle pool must remain strictly bounded');
});

test('Complete procedural Web Audio sound asset suite: all gameplay audio events emit and map to SoundEngine synthesizers', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');
  const requiredSynthMethods = [
    'playCannon',
    'playCarrierCatapult',
    'playBoostIgnition',
    'playAbDepleted',
    'playBrakeEngage',
    'playMetallicImpact',
    'playHullHit',
    'playMayday',
    'playExplosion',
    'playKillConfirm',
    'playOverheat',
    'playCooled',
    'playRollWhoosh',
    'playEvadeWhip',
    'playMissileLaunch',
    'playMissileIgnite',
    'playDryClick',
    'playEnemyFire',
    'playTargetLock',
    'playCamSwitch',
    'playUiClick',
    'stepMusic'
  ];
  for (const fn of requiredSynthMethods) {
    assert.ok(html.includes(`${fn}(`), `SoundEngine must implement sound asset method ${fn}()`);
  }
  assert.match(html, /id="setMusicBtn"/, 'Settings modal must expose COMBAT MUSIC toggle');

  // Verify all 4 user-uploaded OGG audio files exist in public/assets/aistudio/ and are referenced directly
  const uploadedAudioFiles = [
    'laser_5f95f538.ogg',
    'launch_afterburner_fcdd9de4.ogg',
    'missile_explode_280af27d.ogg',
    'afterburner_4862caf0.ogg'
  ];
  for (const file of uploadedAudioFiles) {
    const assetUrl = `/assets/aistudio/${file}`;
    assert.ok(html.includes(assetUrl), `Scrapjaw.html must reference uploaded audio asset ${assetUrl}`);
    const fullPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', file);
    assert.ok(fs.existsSync(fullPath), `Uploaded audio file must exist at ${fullPath}`);
    assert.ok(fs.statSync(fullPath).size > 1024, `Uploaded audio file ${file} must be non-empty`);
  }

  // Verify core simulation emits the new sound events cleanly!
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: true, seed: 303 });
  const seenEvents = new Set<string>();
  const collect = () => {
    for (const ev of sim.events) seenEvents.add(ev.type);
  };

  // Carrier launch emits carrier_launch
  core.stepSimulation(sim, 1 / 60, null);
  collect();
  assert.ok(seenEvents.has('carrier_launch'), 'Carrier launch must emit carrier_launch sound event');

  // Finish launch
  for (let i = 0; i < 120; i++) {
    core.stepSimulation(sim, 1 / 60, null);
    collect();
  }

  // Speed brake emits brake_start
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: true, fire: false, roll: false, evadeDir: 0, missile: false });
  collect();
  assert.ok(seenEvents.has('brake_start'), 'Speed brake must emit brake_start sound event');

  // Evade emits evade
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 1, missile: false });
  collect();
  assert.ok(seenEvents.has('evade'), 'Evade must emit evade sound event');

  // Camera switch emits cam_switch
  core.cycleCameraView(sim);
  collect();
  assert.ok(seenEvents.has('cam_switch'), 'Camera switch must emit cam_switch sound event');

  // Missile empty emits missile_empty
  sim.fighter.missileAmmo = 0;
  sim.fighter.missileCooldown = 0;
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: true });
  collect();
  assert.ok(seenEvents.has('missile_empty'), 'Launching missile with 0 ammo must emit missile_empty sound event');

  // Missile drop -> ignite emits missile_launch & missile_ignite
  sim.fighter.missileAmmo = 2;
  sim.fighter.missileCooldown = 0;
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: true });
  collect();
  for (let i = 0; i < 24; i++) {
    core.stepSimulation(sim, 1 / 60, null);
    collect();
  }
  assert.ok(seenEvents.has('missile_launch'), 'Missile drop must emit missile_launch sound event');
  assert.ok(seenEvents.has('missile_ignite'), 'Missile booster ignition must emit missile_ignite sound event');

  // Hull hit -> fatal hit emits hull_hit & mayday
  sim.fighter.hull = 1;
  sim.fighter.invulnTimer = 0;
  sim.fighter.rollTimer = 0;
  sim.fighter.evadeTimer = 0;
  sim.enemyBolts.push({ x: sim.fighter.x, y: sim.fighter.y, z: sim.fighter.z, vx: 0, vy: 0, vz: 0, life: 1, kind: 'wasp' });
  core.stepSimulation(sim, 1 / 60, null);
  collect();
  assert.ok(seenEvents.has('hull_hit'), 'Player damage must emit hull_hit sound event');
  assert.ok(seenEvents.has('player_eject'), 'Fatal hull breach must emit player_eject siren/radio event');
});

test('33 Radio MP3 voice assets, straight-rail missile flight, enemy homing missiles + flares/evade defeat, Red Falken boss & Human Fighter Pilot', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');

  // 1. Verify ALL 33 uploaded radio MP3 files exist on disk and are referenced in Scrapjaw.html
  const radioFiles = [
    'radio_enemy_flare_1c136504.mp3',
    'radio_flare_decoy_4d065435.mp3',
    'radio_laser_69336472.mp3',
    'radio_launch_awacs_cleared_e4d29987.mp3',
    'radio_launch_pilot_afterburner_2bf3d8a1.mp3',
    'radio_launch_pilot_rolling_76b429d7.mp3',
    'radio_low_hull_f565de79.mp3',
    'radio_missile_alert_2af61502.mp3',
    'radio_missile_away_b0c7949b.mp3',
    'radio_missile_close_d80ff746.mp3',
    'radio_no_flares_181f4ce3.mp3',
    'radio_pull_up_585716cb.mp3',
    'radio_rescue_awacs_1_6718ce88.mp3',
    'radio_rescue_awacs_2_abafe95a.mp3',
    'radio_rescue_awacs_3_36c41612.mp3',
    'radio_rescue_pilot_drifting_1e2d15e4.mp3',
    'radio_rescue_pilot_smoke_3510da4c.mp3',
    'radio_rescue_pilot_thanks_43d2c55d.mp3',
    'radio_rotate_evade_awacs_c8cdaabd.mp3',
    'radio_rotate_evade_pilot_4a0b9bd3.mp3',
    'radio_splash_1_7818e9fe.mp3',
    'radio_splash_2_3c5e4e60.mp3',
    'radio_splash_3_f9fcbdc9.mp3',
    'radio_splash_4_7fb9b9c6.mp3',
    'radio_tank_down_1_9d02fa02.mp3',
    'radio_tank_down_2_b29d34d3.mp3',
    'radio_target_awacs_bandit_ed7e25e8.mp3',
    'radio_target_pilot_lock_0c16964b.mp3',
    'radio_victory_awacs_f0286f3e.mp3',
    'radio_victory_pilot_3d040f32.mp3',
    'radio_boss_falken_d3cf08c5.mp3',
    'radio_boundary_897237df.mp3',
    'radio_eject_4655d354.mp3'
  ];
  assert.equal(radioFiles.length, 33, 'Must verify all 33 uploaded radio voice assets');
  for (const file of radioFiles) {
    const assetUrl = `/assets/aistudio/${file}`;
    assert.ok(html.includes(assetUrl), `Scrapjaw.html must reference radio voice asset ${assetUrl}`);
    const fullPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', file);
    assert.ok(fs.existsSync(fullPath), `Radio voice asset must exist at ${fullPath}`);
    assert.ok(fs.statSync(fullPath).size > 1024, `Radio voice asset ${file} must be non-empty`);
  }
  assert.match(html, /id="radioBanner"/, 'HUD must include tactical Radio Comms banner');
  assert.match(html, /id="setRadioBtn"/, 'Settings modal must include RADIO COMMS toggle');

  // 2. Verify Human Fighter Pilot replacement (no green orc in 3D cockpit or 2D portrait)
  assert.match(html, /STORM 1/, 'Human fighter pilot callsign STORM 1 must appear in comms/HUD');
  assert.match(html, /HUMAN_SKIN/, '3D fighter cockpit mesh must render Human Fighter Pilot skin');
  assert.match(html, /VISOR_GOLD/, '3D fighter cockpit mesh must render Human Fighter Pilot gold visor');
  assert.match(html, /HELMET_WHT/, '3D fighter cockpit mesh must render Human Fighter Pilot helmet');
  assert.doesNotMatch(html, /ORC_GREEN/, '3D fighter cockpit must no longer use green orc pilot geometry');

  // 3. Verify sleek straight-rail missile drop & ignition orientation (nose stays locked straight along forward axis!)
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 707 });
  sim.fighter.y = 320;
  sim.fighter.yaw = 0;
  sim.fighter.pitch = 0;
  sim.fighter.bank = 0;
  sim.fighter.targetBank = 0;
  // Move enemies far away & clear targets so missile flies dead straight in open sky with zero lock pull
  for (const en of sim.enemies) {
    en.z = core.wrapWorld(sim.fighter.z - 1500);
  }
  sim.targets.length = 0;
  core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: true, flare: false });
  assert.equal(sim.missiles.length, 1, 'Straight missile must spawn');
  const m = sim.missiles[0];
  assert.ok(Math.abs(m.dirX) < 0.01 && Math.abs(m.dirY) < 0.01 && m.dirZ > 0.99, `Missile nose must start dead straight along fighter forward axis, got (${m.dirX}, ${m.dirY}, ${m.dirZ})`);
  const initialX = m.x;
  for (let i = 0; i < 45; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  }
  assert.ok(sim.missiles.length === 1, 'Unobstructed straight missile must stay alive during boost');
  assert.equal(sim.missiles[0].phase, 'homing', 'Missile must transition smoothly into boosted flight');
  assert.ok(Math.abs(sim.missiles[0].dirX) < 0.01 && Math.abs(sim.missiles[0].dirY) < 0.01 && sim.missiles[0].dirZ > 0.99,
    `Unlocked missile must fly dead straight with zero wobble/tumbling! dir=(${sim.missiles[0].dirX}, ${sim.missiles[0].dirY}, ${sim.missiles[0].dirZ})`);
  assert.ok(Math.abs(core.wrapDelta(sim.missiles[0].x, initialX)) < 1.0, 'Straight missile must not drift laterally off centerline');

  // 4. Verify Enemy Homing Missile launch + Countermeasure Flare decoy defeat + Empty flare warning!
  const sim2 = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 708 });
  sim2.fighter.y = 180;
  const attacker = sim2.enemies[0];
  attacker.kind = 'boar';
  attacker.crashing = false;
  attacker.x = sim2.fighter.x;
  attacker.y = sim2.fighter.y + 5;
  attacker.z = core.wrapWorld(sim2.fighter.z + 280);
  attacker.yaw = Math.PI; // facing directly toward player!
  attacker.pitch = 0;
  attacker.missileCooldown = 0;

  let launchedEnemyMissile = false;
  let sawMissileAlert = false;
  for (let i = 0; i < 15; i++) {
    core.stepSimulation(sim2, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
    if (sim2.enemyMissiles.length > 0) launchedEnemyMissile = true;
    if (sim2.events.some((e: { type: string }) => e.type === 'enemy_missile_launch')) sawMissileAlert = true;
  }
  assert.equal(launchedEnemyMissile, true, 'Enemy fighter facing player must launch a homing missile');
  assert.equal(sawMissileAlert, true, 'Enemy missile launch must emit enemy_missile_launch event');

  // Deploy flares -> immediately decoys the incoming enemy missile!
  const flareBefore = sim2.fighter.flareAmmo;
  core.stepSimulation(sim2, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: true });
  assert.equal(sim2.fighter.flareAmmo, flareBefore - 1, 'Deploying flares must consume 1 flare charge');
  assert.ok(sim2.flares.length >= 4, 'Deploying flares must spawn visible magnesium flare decoys');
  assert.equal(sim2.enemyMissiles[0].decoyed, true, 'Incoming enemy missile must be decoyed by flares');
  assert.ok(sim2.events.some((e: { type: string; defeated?: number }) => e.type === 'flare_deploy' && (e.defeated || 0) >= 1),
    'Decoying missile must emit flare_deploy event with defeated >= 1');
  assert.ok(sim2.enemyMissilesDefeated >= 1, 'enemyMissilesDefeated counter must increment');

  // Empty flares emits flare_empty radio event
  sim2.fighter.flareAmmo = 0;
  sim2.fighter.flareCooldown = 0;
  core.stepSimulation(sim2, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: true });
  assert.ok(sim2.events.some((e: { type: string }) => e.type === 'flare_empty'), 'Pressing flare with 0 ammo must emit flare_empty event');

  // 5. Verify Barrel Roll / Evade also defeats close incoming enemy missiles!
  sim2.enemyMissiles.length = 0;
  sim2.enemyMissiles.push({
    x: sim2.fighter.x, y: sim2.fighter.y, z: core.wrapWorld(sim2.fighter.z + 90),
    dirX: 0, dirY: 0, dirZ: -1,
    vx: 0, vy: 0, vz: -220,
    speed: 220, life: 4.0, closeWarned: true, decoyed: false, evaded: false
  });
  core.stepSimulation(sim2, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: true, evadeDir: 0, missile: false, flare: false });
  assert.equal(sim2.enemyMissiles[0].evaded, true, 'Executing Barrel Roll near incoming missile must shake its lock');
  assert.ok(sim2.events.some((e: { type: string }) => e.type === 'missile_evaded'), 'Shaking enemy missile via roll/evade must emit missile_evaded radio event');
});

test('Mobile HOTAS touch controls include dedicated YAW L / YAW R rudder pedals, Pitch+Roll gimbal stick & sculpted SVG buttons', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');
  assert.match(html, /id="btnYawL"[^>]*data-testid="btn-yaw-left"/, 'Mobile UI must include dedicated Yaw Left button');
  assert.match(html, /id="btnYawR"[^>]*data-testid="btn-yaw-right"/, 'Mobile UI must include dedicated Yaw Right button');
  assert.match(html, /input\.btnYawLDown\) turnX -= 1/, 'YAW L button must steer turnX left (-1)');
  assert.match(html, /input\.btnYawRDown\) turnX \+= 1/, 'YAW R button must steer turnX right (+1)');
  assert.match(html, /swingX = clamp\(swingX \+ input\.joyX/, 'Mobile flight stick X-axis must control Roll (swingX)');
  assert.match(html, /class="mBtn mFireHero"/, 'Mobile UI must feature sculpted hero circular FIRE trigger');
  assert.match(html, /id="mMslCount"/, 'Mobile MSL button must preserve SVG icon with live inner ammo counter');
  assert.match(html, /id="mFlrCount"/, 'Mobile FLR button must preserve SVG icon with live inner flare counter');
  assert.match(html, /id="mCamMode"/, 'Mobile CAM button must preserve SVG icon with live inner camera label');

  // Verify pure yaw left (-1) and yaw right (+1) turn fighter yaw cleanly in opposite directions
  const sim = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 909 });
  sim.fighter.y = 200;
  const startYaw = sim.fighter.yaw;
  for (let i = 0; i < 30; i++) {
    core.stepSimulation(sim, 1 / 60, { turnX: -1, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  }
  const yawAfterLeft = sim.fighter.yaw;
  assert.ok(yawAfterLeft !== startYaw, 'Holding YAW L (turnX=-1) must rotate fighter yaw');

  const simR = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 909 });
  simR.fighter.y = 200;
  for (let i = 0; i < 30; i++) {
    core.stepSimulation(simR, 1 / 60, { turnX: 1, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  }
  const yawAfterRight = simR.fighter.yaw;
  assert.ok(Math.sign(yawAfterLeft - startYaw) === -Math.sign(yawAfterRight - startYaw),
    `YAW L and YAW R must turn heading in exact opposite directions (L=${yawAfterLeft - startYaw}, R=${yawAfterRight - startYaw})`);
});

test('Full 360-degree vertical pitch loop (up -> inverted -> dive down), expanded enemy standoff airspace, and silent incoming-missile radio', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');

  // 1. Incoming enemy missile events must NOT queue radio voice alerts ('missile_alert' / 'missile_close')
  assert.doesNotMatch(html, /queueRadio\(\s*['"]missile_alert['"]/, 'Incoming enemy missile must NOT play missile_alert radio voice');
  assert.doesNotMatch(html, /queueRadio\(\s*['"]missile_close['"]/, 'Close incoming enemy missile must NOT play missile_close radio voice');

  // 2. Expanded Enemy Airspace: freshly spawned enemies stay well separated from the player & break off if too close
  const simSpawn = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 1111 });
  let minSpawnDist = Infinity;
  for (const en of simSpawn.enemies) {
    const d = Math.hypot(core.wrapDelta(en.x, simSpawn.fighter.x), en.y - simSpawn.fighter.y, core.wrapDelta(en.z, simSpawn.fighter.z));
    if (d < minSpawnDist) minSpawnDist = d;
  }
  assert.ok(minSpawnDist >= 350, `Spawned enemies must start in expanded airspace well clear of player (>=350m), got ${minSpawnDist.toFixed(1)}m`);

  // Place a Wasp close to player (130m) and verify it turns away to open standoff distance
  const closeWasp = simSpawn.enemies[0];
  closeWasp.kind = 'wasp';
  closeWasp.crashing = false;
  simSpawn.fighter.y = 220;
  closeWasp.x = simSpawn.fighter.x;
  closeWasp.y = simSpawn.fighter.y;
  closeWasp.z = core.wrapWorld(simSpawn.fighter.z + 130);
  closeWasp.yaw = Math.PI; // initially pointing straight at player
  for (let i = 0; i < 210; i++) {
    core.stepSimulation(simSpawn, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: true, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  }
  const distAfterBreak = Math.hypot(core.wrapDelta(closeWasp.x, simSpawn.fighter.x), closeWasp.y - simSpawn.fighter.y, core.wrapDelta(closeWasp.z, simSpawn.fighter.z));
  assert.ok(distAfterBreak > 240, `Close enemy must break away to standoff distance (>240m), got ${distAfterBreak.toFixed(1)}m`);

  // 3. Full 360-degree vertical pitch loop: holding S (pitchY = -1) climbs straight up -> flips inverted -> dives straight down!
  const simLoop = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 1112 });
  simLoop.fighter.y = 260;
  simLoop.fighter.pitch = 0;
  simLoop.fighter.targetPitch = 0;
  simLoop.fighter.bank = 0;
  simLoop.fighter.targetBank = 0;
  simLoop.fighter.yaw = 0;

  let sawStraightUp = false;
  let sawInvertedTop = false;
  let sawDivingDown = false;
  for (let i = 0; i < 240; i++) {
    core.stepSimulation(simLoop, 1 / 60, { turnX: 0, swingX: 0, pitchY: -1, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
    const f = simLoop.fighter;
    const cam = simLoop.camera;
    assert.ok(Number.isFinite(f.pitch) && Number.isFinite(cam.upY), 'Pitch & camera up vector must remain finite across 360° loop');
    if (f.vy > 85) sawStraightUp = true;
    if (cam.upY < -0.7 && f.vz < -75) sawInvertedTop = true;
    if (sawInvertedTop && f.vy < -75) sawDivingDown = true;
  }
  assert.equal(sawStraightUp, true, 'Holding pull-up must climb straight vertically upward (vy > 85)');
  assert.equal(sawInvertedTop, true, 'Continuing pull-up must smoothly flip inverted over the top (cam.upY < -0.7 & heading reversed)');
  assert.equal(sawDivingDown, true, 'Continuing loop past inverted must smoothly rotate straight into downward dive (vy < -75)');
});

test('5 Hangar fighter aircraft, 1-hit building crash -> pilot eject + mid-air rescue, and Evade dodging incoming missiles', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');

  // 1. Hangar UI + 5 distinct aircraft models & specs + Mobile Evade button
  assert.equal(core.AIRCRAFT_CATALOG.length, 5, 'Hangar must provide exactly 5 selectable fighter aircraft');
  const names = new Set(core.AIRCRAFT_CATALOG.map((a: { name: string }) => a.name));
  assert.equal(names.size, 5, 'All 5 Hangar aircraft must have distinct names');
  assert.match(html, /buildFighterMeshVariant\(/, 'Renderer must build bespoke 3D mesh geometry for each of the 5 aircraft');
  assert.match(html, /id="aircraftList"/, 'Hangar dock must render the 5-aircraft selector strip');
  assert.match(html, /id="btnEvadeMob"[^>]*data-testid="btn-evade-mob"/, 'Mobile HUD must expose dedicated 1-tap EVADE button');

  // Verify applying each aircraft changes fighter combat/flight capabilities accurately
  const simTitan = core.createSimulation(world, { autostart: true, fromCarrier: false, aircraftId: 2, seed: 1201 });
  const simViper = core.createSimulation(world, { autostart: true, fromCarrier: false, aircraftId: 1, seed: 1201 });
  assert.ok(simTitan.fighter.maxHull > simViper.fighter.maxHull, 'Heavy Titan Aegis must have higher maxHull than Viper-X9');
  assert.ok(simViper.fighter.baseSpeed > simTitan.fighter.baseSpeed, 'Interceptor Viper-X9 must have higher baseSpeed than Titan Aegis');
  assert.equal(simTitan.aircraftId, 2);

  // 2. 1-Hit Building Crash immediately destroys player jet (even from full maxHull!) and triggers Pilot Eject + Mid-Air Rescue
  const simCrash = core.createSimulation(world, { autostart: true, fromCarrier: false, aircraftId: 2, seed: 1202 });
  simCrash.scrap = 750;
  simCrash.enemyKills = 4;
  simCrash.fighter.invulnTimer = 0;
  assert.equal(simCrash.fighter.hull, simCrash.fighter.maxHull, 'Start at full Titan armor before building impact');

  // Locate any solid tall tower/structure cell in the generated station world
  let buildingPos: { x: number; y: number; z: number } | null = null;
  outer: for (let gz = 20; gz < 480; gz += 4) {
    for (let gx = 20; gx < 480; gx += 4) {
      const wx = gx * core.CELL_SIZE + 6;
      const wz = gz * core.CELL_SIZE + 6;
      const c = core.queryCell(world, wx, wz);
      if (c.type === core.CELL_TOWER && c.structH - c.deckH > 30) {
        const hit = core.checkWorldPointSolid(world, wx, c.deckH + 18, wz, 2.0);
        if (hit.hit && hit.kind !== 'deck' && hit.kind !== 'slag') {
          buildingPos = { x: wx, y: c.deckH + 18, z: wz };
          break outer;
        }
      }
    }
  }
  assert.ok(buildingPos, 'World must contain solid tall tower buildings to test 1-hit building crash');
  simCrash.fighter.x = buildingPos.x;
  simCrash.fighter.y = buildingPos.y;
  simCrash.fighter.z = buildingPos.z;

  core.stepSimulation(simCrash, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  assert.equal(simCrash.mode, 'ejecting', 'Single collision with a solid building must instantly destroy jet and trigger Pilot Eject');
  assert.equal(simCrash.fighter.hull, 0, 'Building impact must reduce hull straight to 0 in 1 hit');
  assert.equal(simCrash.ejectReason, 'building_crash', 'Eject reason must record building_crash');

  // Step through entire 2.75s Eject + Parachute + Mid-Air Replacement Jet rescue
  for (let i = 0; i < 200; i++) {
    core.stepSimulation(simCrash, 1 / 60, null);
    if (simCrash.mode === 'playing') break;
  }
  assert.equal(simCrash.mode, 'playing', 'Pilot must seamlessly board replacement jet mid-air and resume flight');
  assert.equal(simCrash.fighter.launching, false, 'Replacement jet must spawn flying mid-air without restarting on carrier');
  assert.equal(simCrash.fighter.hull, simCrash.fighter.maxHull, 'Replacement jet must have full hull');
  assert.equal(simCrash.scrap, 750, 'Scrap score must be preserved across pilot eject rescue');
  assert.equal(simCrash.enemyKills, 4, 'Kill count must be preserved across pilot eject rescue');

  // 3. Evade (A 2x / D 2x) shakes incoming enemy missiles up to 240m and awards +50 scrap bonus
  const simEvade = core.createSimulation(world, { autostart: true, fromCarrier: false, aircraftId: 3, seed: 1203 });
  simEvade.fighter.y = 220;
  simEvade.scrap = 100;
  simEvade.enemyMissiles.push({
    x: simEvade.fighter.x, y: simEvade.fighter.y, z: core.wrapWorld(simEvade.fighter.z + 200),
    dirX: 0, dirY: 0, dirZ: -1,
    vx: 0, vy: 0, vz: -225,
    speed: 225, life: 4.5, closeWarned: false, decoyed: false, evaded: false
  });
  core.stepSimulation(simEvade, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 1, missile: false, flare: false });
  assert.equal(simEvade.enemyMissiles[0].evaded, true, 'Spinning Evade must shake incoming enemy missile at 200m range');
  assert.equal(simEvade.scrap, 150, 'Evading an enemy missile must award +50 scrap bonus');
  assert.ok(simEvade.events.some((e: { type: string }) => e.type === 'missile_evaded'), 'Evading enemy missile must emit missile_evaded event');
});

test('Fullscreen + Landscape controls, 100m enemy missile proximity warning, and seamless loop map airspace (never exits map)', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');

  // 1. Fullscreen + Landscape UI, orientation lock & hotkey
  assert.match(html, /id="btnFullscreen"[^>]*data-testid="btn-fullscreen"/, 'Top bar must expose Fullscreen + Landscape button');
  assert.match(html, /id="setFullscreenBtn"[^>]*data-testid="set-fullscreen-btn"/, 'Settings modal must expose Fullscreen + Landscape toggle');
  assert.match(html, /id="landscapePrompt"[^>]*data-testid="landscape-prompt"/, 'Mobile portrait must include Fullscreen Landscape prompt');
  assert.match(html, /screen\.orientation\.lock\(['"]landscape['"]\)/, 'Fullscreen mode must attempt landscape orientation lock');
  assert.match(html, /id="missileWarn100"[^>]*data-testid="missile-warn-100"/, 'HUD must include dedicated 100m missile proximity alert banner');
  assert.match(html, /playProximity100Beep\(/, 'SoundEngine must synthesize cockpit RWR proximity alarm for <=100m missiles');

  // 2. Exact 100m Enemy Missile Proximity Danger Alert
  const simProx = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 1301 });
  simProx.fighter.y = 200;
  simProx.enemyMissiles.push({
    x: simProx.fighter.x, y: simProx.fighter.y, z: core.wrapWorld(simProx.fighter.z + 145),
    dirX: 0, dirY: 0, dirZ: -1,
    vx: 0, vy: 0, vz: -210,
    speed: 210, life: 4.0, closeWarned: false, decoyed: false, evaded: false
  });
  core.stepSimulation(simProx, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  assert.equal(simProx.missileDanger100, false, 'Missile at ~145m (>100m) must NOT trigger 100m danger state yet');

  // Advance until missile crosses inside <= 100m
  let sawClose100Event = false;
  for (let i = 0; i < 30; i++) {
    core.stepSimulation(simProx, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
    if (simProx.events.some((e: { type: string }) => e.type === 'enemy_missile_close')) sawClose100Event = true;
    if (simProx.missileDanger100) break;
  }
  assert.equal(simProx.missileDanger100, true, 'Enemy missile within <=100m must activate missileDanger100 warning');
  assert.equal(sawClose100Event, true, 'Crossing <=100m must emit enemy_missile_close event');
  assert.ok(simProx.nearestEnemyMissileDist <= 100.0, `Nearest missile distance must be <=100m, got ${simProx.nearestEnemyMissileDist}`);

  // Evading immediately clears 100m danger warning!
  core.stepSimulation(simProx, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 1, missile: false, flare: false });
  core.stepSimulation(simProx, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
  assert.equal(simProx.missileDanger100, false, 'Evading the <=100m missile must immediately clear missileDanger100');

  // 3. Seamless 360-degree Map Flight Loop (horizontal wrap + smooth upper dome loop with zero boundary exits!)
  const simLoop = core.createSimulation(world, { autostart: true, fromCarrier: false, seed: 1302 });
  simLoop.fighter.y = 220;
  simLoop.fighter.yaw = 0;
  simLoop.fighter.pitch = 0;
  simLoop.fighter.targetPitch = 0;
  simLoop.fighter.bank = 0;
  simLoop.fighter.targetBank = 0;
  simLoop.fighter.z = core.WORLD_SIZE - 40; // right before the 6,144m loop edge

  for (let i = 0; i < 60; i++) {
    core.stepSimulation(simLoop, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: true, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
    assert.ok(simLoop.fighter.z >= 0 && simLoop.fighter.z < core.WORLD_SIZE, 'Z must remain strictly inside seamless [0, WORLD_SIZE) loop');
    assert.ok(Math.abs(simLoop.camera.z - simLoop.fighter.z) < 60, 'Camera Z must remain seamlessly continuous across map loop wrap');
  }
  assert.ok(simLoop.mapLoops >= 1, `Crossing map edge must seamlessly loop and increment mapLoops, got ${simLoop.mapLoops}`);
  assert.ok(simLoop.fighter.z < 500, `Fighter must seamlessly wrap past 6,144m back into start of loop, got z=${simLoop.fighter.z}`);

  // Upper orbital dome softly curves steep climbers back into playable airspace with ZERO boundary_warn exit!
  simLoop.fighter.y = 570;
  simLoop.fighter.pitch = 0.72;
  simLoop.fighter.targetPitch = 0.72;
  let sawBoundaryExit = false;
  for (let i = 0; i < 90; i++) {
    core.stepSimulation(simLoop, 1 / 60, { turnX: 0, swingX: 0, pitchY: 0, boost: false, brake: false, fire: false, roll: false, evadeDir: 0, missile: false, flare: false });
    if (simLoop.events.some((e: { type: string }) => e.type === 'boundary_warn')) sawBoundaryExit = true;
    assert.ok(simLoop.fighter.y <= 620.001, `Fighter must stay inside seamless upper dome (<=620m), got y=${simLoop.fighter.y}`);
  }
  assert.equal(sawBoundaryExit, false, 'Seamless loop airspace must never emit leaving-combat-zone boundary warnings');
  assert.ok(simLoop.fighter.pitch < 0.35, `Upper orbital dome must smoothly curve nose back into combat airspace, got pitch=${simLoop.fighter.pitch}`);
});

test('Android PWA readiness & native Capacitor APK build configuration: manifest, icons, install UI, offline badge & CI workflow', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');

  // 1. All 5 required icon assets exist in public/ and are non-empty
  const iconFiles = [
    'icon.svg',
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
    'apple-touch-icon.png',
  ];
  for (const file of iconFiles) {
    const full = path.resolve(process.cwd(), 'public', file);
    assert.ok(fs.existsSync(full), `Missing Android/PWA icon asset: public/${file}`);
    assert.ok(fs.statSync(full).size > 200, `Icon asset public/${file} must be non-empty`);
  }

  // 2. Web App Manifest strictly complies with Android installability & fullscreen landscape specs
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'public/manifest.webmanifest must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.id, '/', 'Manifest id must be "/"');
  assert.equal(manifest.start_url, '/', 'Manifest start_url must be "/"');
  assert.equal(manifest.scope, '/', 'Manifest scope must be "/"');
  assert.equal(manifest.display, 'fullscreen', 'Android game manifest should launch in fullscreen mode');
  assert.equal(manifest.orientation, 'landscape', 'Android game manifest must request landscape orientation');
  assert.ok(typeof manifest.short_name === 'string' && manifest.short_name.length <= 12, `Manifest short_name must be <= 12 chars, got "${manifest.short_name}"`);
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'Manifest must define 192, 512 any, and 512 maskable icons');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '192x192' && i.purpose === 'any'), 'Manifest must include 192x192 any icon');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'any'), 'Manifest must include 512x512 any icon');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'maskable'), 'Manifest must include separate 512x512 maskable icon');

  // 3. HTML head meta tags, mandatory in-app Install Android App UI & Offline Mode badge
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/, 'HTML head must include PNG apple-touch-icon');
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/, 'HTML head must link manifest.webmanifest');
  assert.match(html, /<meta name="theme-color" content="#0a0c12"/, 'HTML head must declare theme-color');
  assert.match(html, /id="menuInstallApp"[^>]*data-testid="menu-install-app"/, 'Main menu must include Install Android App button');
  assert.match(html, /id="setInstallBtn"[^>]*data-testid="set-install-btn"/, 'Settings modal must include Android App install button');
  assert.match(html, /id="installGuideOverlay"[^>]*data-testid="install-guide-overlay"/, 'Install Android App modal must exist');
  assert.match(html, /id="offlineBadge"[^>]*data-testid="offline-badge"/, 'Subtle offline indicator badge must exist');
  assert.match(html, /beforeinstallprompt/, 'Must listen for beforeinstallprompt for 1-tap Android install');

  // 4. Native Capacitor APK configuration & GitHub Actions APK build workflow
  const capPath = path.resolve(process.cwd(), 'capacitor.config.json');
  assert.ok(fs.existsSync(capPath), 'capacitor.config.json must exist');
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  assert.equal(cap.appId, 'com.skyburner.game', 'Capacitor appId must be configured');
  assert.equal(cap.webDir, 'dist', 'Capacitor webDir must point to Vite dist output');

  const wfPath = path.resolve(process.cwd(), '.github/workflows/build-android-apk.yml');
  assert.ok(fs.existsSync(wfPath), 'GitHub Actions build-android-apk.yml workflow must exist');
  const wf = fs.readFileSync(wfPath, 'utf8');
  assert.match(wf, /gradlew assembleDebug/, 'Workflow must compile app-debug.apk via Gradle');
  assert.match(wf, /sensorLandscape/, 'Workflow must configure landscape orientation in AndroidManifest.xml');
});


test('Android PWA readiness & native Capacitor APK build configuration: manifest, icons, install UI, offline badge & CI workflow', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'Scrapjaw.html'), 'utf8');

  // 1. All 5 required icon assets exist in public/ and are non-empty
  const iconFiles = [
    'icon.svg',
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
    'apple-touch-icon.png',
  ];
  for (const file of iconFiles) {
    const full = path.resolve(process.cwd(), 'public', file);
    assert.ok(fs.existsSync(full), `Missing Android/PWA icon asset: public/${file}`);
    assert.ok(fs.statSync(full).size > 200, `Icon asset public/${file} must be non-empty`);
  }

  // 2. Web App Manifest strictly complies with Android installability & fullscreen landscape specs
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'public/manifest.webmanifest must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.id, '/', 'Manifest id must be "/"');
  assert.equal(manifest.start_url, '/', 'Manifest start_url must be "/"');
  assert.equal(manifest.scope, '/', 'Manifest scope must be "/"');
  assert.equal(manifest.display, 'fullscreen', 'Android game manifest should launch in fullscreen mode');
  assert.equal(manifest.orientation, 'landscape', 'Android game manifest must request landscape orientation');
  assert.ok(typeof manifest.short_name === 'string' && manifest.short_name.length <= 12, `Manifest short_name must be <= 12 chars, got "${manifest.short_name}"`);
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'Manifest must define 192, 512 any, and 512 maskable icons');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '192x192' && i.purpose === 'any'), 'Manifest must include 192x192 any icon');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'any'), 'Manifest must include 512x512 any icon');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'maskable'), 'Manifest must include separate 512x512 maskable icon');

  // 3. HTML head meta tags, mandatory in-app Install Android App UI & Offline Mode badge
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/, 'HTML head must include PNG apple-touch-icon');
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/, 'HTML head must link manifest.webmanifest');
  assert.match(html, /<meta name="theme-color" content="#0a0c12"/, 'HTML head must declare theme-color');
  assert.match(html, /id="menuInstallApp"[^>]*data-testid="menu-install-app"/, 'Main menu must include Install Android App button');
  assert.match(html, /id="setInstallBtn"[^>]*data-testid="set-install-btn"/, 'Settings modal must include Android App install button');
  assert.match(html, /id="installGuideOverlay"[^>]*data-testid="install-guide-overlay"/, 'Install Android App modal must exist');
  assert.match(html, /id="offlineBadge"[^>]*data-testid="offline-badge"/, 'Subtle offline indicator badge must exist');
  assert.match(html, /beforeinstallprompt/, 'Must listen for beforeinstallprompt for 1-tap Android install');

  // 4. Native Capacitor APK configuration & GitHub Actions APK build workflow
  const capPath = path.resolve(process.cwd(), 'capacitor.config.json');
  assert.ok(fs.existsSync(capPath), 'capacitor.config.json must exist');
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  assert.equal(cap.appId, 'com.skyburner.game', 'Capacitor appId must be configured');
  assert.equal(cap.webDir, 'dist', 'Capacitor webDir must point to Vite dist output');

  const wfPath = path.resolve(process.cwd(), '.github/workflows/build-android-apk.yml');
  assert.ok(fs.existsSync(wfPath), 'GitHub Actions build-android-apk.yml workflow must exist');
  const wf = fs.readFileSync(wfPath, 'utf8');
  assert.match(wf, /gradlew assembleDebug/, 'Workflow must compile app-debug.apk via Gradle');
  assert.match(wf, /sensorLandscape/, 'Workflow must configure landscape orientation in AndroidManifest.xml');
});





