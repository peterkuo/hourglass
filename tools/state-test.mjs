// Deterministic volume-conservation, mid-flow 20x flip, and background delta-time verification.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  H_GLASS,
  H_INNER,
  TOTAL_SAND_VOLUME,
  SINGLE_BULB_VOLUME,
  STEADY_CRATER_SLOPE,
  STEADY_CONE_SLOPE,
  rOuterAt,
  rInnerAt,
  computeTopVolume,
  computeBotVolume,
  solveTopLevel,
  solveBotLevel,
  createHourglassEngine
} = require('../app.js');

// 0. Double-wall borosilicate geometry check: pinched neck wall thicker than bulb belly wall
{
  const neckWall = rOuterAt(0) - rInnerAt(0);
  const bellyWall = rOuterAt(0.54) - rInnerAt(0.54);
  assert.ok(neckWall > bellyWall * 2.0, `Expected thicker borosilicate neck wall (${neckWall}) > 2x belly wall (${bellyWall})`);
  assert.ok(H_INNER < H_GLASS && SINGLE_BULB_VOLUME > TOTAL_SAND_VOLUME);
}

// (a) Monotonic height <-> volume mapping & strict V_top + V_bottom === V_total across [0, 1]
{
  let prevTopLevel = -Infinity;
  let prevBotLevel = -Infinity;

  for (let step = 0; step <= 100; step++) {
    const fracTop = step / 100;
    const fracBot = 1 - fracTop;
    const targetTopV = fracTop * TOTAL_SAND_VOLUME;
    const targetBotV = fracBot * TOTAL_SAND_VOLUME;

    const hTop = solveTopLevel(targetTopV, STEADY_CRATER_SLOPE);
    const hBot = solveBotLevel(targetBotV, STEADY_CONE_SLOPE);
    assert.ok(Number.isFinite(hTop) && Number.isFinite(hBot), `Non-finite solved level at step=${step}`);

    assert.ok(hTop > prevTopLevel, `Top sand level must increase strictly monotonically at step=${step}: ${hTop} <= ${prevTopLevel}`);
    if (step > 0) {
      // As fracBot decreases from 1 to 0, hBot strictly decreases
      assert.ok(hBot < prevBotLevel, `Bottom cone level must decrease strictly monotonically at step=${step}: ${hBot} >= ${prevBotLevel}`);
    }
    prevTopLevel = hTop;
    prevBotLevel = hBot;

    const actualTopV = fracTop === 0 ? 0 : computeTopVolume(hTop, STEADY_CRATER_SLOPE);
    const actualBotV = fracBot === 0 ? 0 : computeBotVolume(hBot, STEADY_CONE_SLOPE);
    assert.ok(Math.abs(actualTopV - targetTopV) < 1e-10, `Top volume inversion error at step=${step}: ${actualTopV} vs ${targetTopV}`);
    assert.ok(Math.abs(actualBotV - targetBotV) < 1e-10, `Bot volume inversion error at step=${step}: ${actualBotV} vs ${targetBotV}`);
    assert.ok(Math.abs((actualTopV + actualBotV) - TOTAL_SAND_VOLUME) < 1e-10, 'Total volume conservation violated');
  }
}

// (b) 10%, 37%, 85%, 100% mid-flow 20 consecutive flips: 100% volume conservation & zero NaN
for (const startPct of [0.10, 0.37, 0.85, 1.00]) {
  let clockMs = 1_000_000;
  const eng = createHourglassEngine({
    durationSec: 180,
    initialTopFrac: startPct,
    nowMs: clockMs
  });

  const initialSnap = eng.update(clockMs);
  assert.ok(Math.abs(initialSnap.topFrac - startPct) < 1e-12);

  for (let flipIdx = 0; flipIdx < 20; flipIdx++) {
    const before = eng.update(clockMs);
    eng.triggerFlip(flipIdx % 2 === 0 ? 1 : -1, clockMs);

    // Sample partway through the 550ms 3D flip AND after settling
    for (const dt of [90, 140, 180, 220]) {
      clockMs += dt;
      const snap = eng.update(clockMs);
      for (const [k, val] of Object.entries(snap)) {
        if (typeof val === 'number') {
          assert.ok(Number.isFinite(val), `NaN/Infinity in snapshot.${k} at startPct=${startPct}, flip=${flipIdx}`);
        }
      }
      assert.ok(
        Math.abs((snap.topVolume + snap.botVolume) - TOTAL_SAND_VOLUME) < 1e-10,
        `Volume drift during flip ${flipIdx} at startPct=${startPct}`
      );
    }

    // Flip finished (90+140+180+220 = 630ms > 550ms): verify swapped sand + slight post-settle flow
    const afterSettle = eng.update(clockMs);
    const expectedBeforeFlow = 1 - before.topFrac;
    assert.ok(
      afterSettle.topFrac <= expectedBeforeFlow + 1e-9 &&
      afterSettle.topFrac >= Math.max(0, expectedBeforeFlow - 0.25 / 180),
      `Unexpected post-flip topFrac=${afterSettle.topFrac} vs expected ~${expectedBeforeFlow}`
    );

    // Also test rapid mid-air double-flip (before 550ms completes!) every 5th iteration
    if (flipIdx % 5 === 2) {
      const preDouble = eng.update(clockMs).topFrac;
      eng.triggerFlip(1, clockMs);
      clockMs += 190; // Mid-air at ~35% of flip!
      const midAir = eng.update(clockMs);
      assert.equal(midAir.mode, 'flipping');
      eng.triggerFlip(-1, clockMs); // Flip right back mid-air!
      clockMs += 650;
      const postDouble = eng.update(clockMs);
      assert.ok(
        Math.abs(postDouble.topFrac - preDouble) < 0.3 / 180,
        `Mid-air double-flip failed conservation: ${postDouble.topFrac} vs ${preDouble}`
      );
    }
  }
}

// (c) Long background tab switch delta-time catch-up & exact convergence to drained idle rest
{
  let clockMs = 5_000_000;
  const eng = createHourglassEngine({
    durationSec: 300, // 5 minutes = 300,000 ms
    initialTopFrac: 1.0,
    nowMs: clockMs
  });

  // 1. Foreground flow for 45 seconds -> exactly 85% left on top, 15% on bottom
  clockMs += 45_000;
  const s1 = eng.update(clockMs);
  assert.ok(Math.abs(s1.topFrac - 0.85) < 1e-12, `Expected 0.85 after 45s/300s, got ${s1.topFrac}`);
  assert.ok(Math.abs(s1.botFrac - 0.15) < 1e-12);
  assert.equal(s1.isActive, true);

  // 2. Simulate 180 seconds hidden in background with zero intermediate rAF ticks -> exact catch-up to 10% left!
  clockMs += 180_000;
  const s2 = eng.update(clockMs);
  assert.ok(Math.abs(s2.topFrac - 0.25) < 1e-12, `Expected exact background catch-up to 0.25, got ${s2.topFrac}`);
  assert.ok(Math.abs((s2.topVolume + s2.botVolume) - TOTAL_SAND_VOLUME) < 1e-10);

  // 3. Simulate another 120 seconds hidden in background (overshoots remaining 75s!) -> exact convergence to 0% top, 100% bottom, idle rest!
  clockMs += 120_000;
  const s3 = eng.update(clockMs);
  assert.equal(s3.topFrac, 0);
  assert.equal(s3.botFrac, 1);
  assert.equal(s3.topVolume, 0);
  assert.equal(s3.botVolume, TOTAL_SAND_VOLUME);
  assert.equal(s3.streamActive, 0);
  assert.equal(s3.justCompleted, true);
  assert.equal(s3.isActive, false);

  // Subsequent idle poll emits justCompleted=false and stays strictly at rest
  clockMs += 10_000;
  const s4 = eng.update(clockMs);
  assert.equal(s4.justCompleted, false);
  assert.equal(s4.isActive, false);
  assert.equal(s4.topFrac, 0);
}

console.log('PASS state-test hourglass: monotonic volume integral, 20x mid-flow flips (10%/37%/85%/100%), background delta convergence');
