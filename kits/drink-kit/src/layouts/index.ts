import * as THREE from 'three/webgpu';
import {
  attachOutline,
  createManagedMaterial,
  createSharedOutlineMaterial,
  type EngineBuildContext,
  type EngineLayoutFactory,
} from '@tinyverse/engine';
import type { TinySceneSpec } from '@tinyverse/schema';
import {
  ANNEX_SLIDE_ANCHORS as A,
  CURVED_STAIR_ANCHORS as C,
  cupSurfaceTransform,
  createHangingDrinkTexture,
  isoPos,
  makeAFrameSignboard,
  makeBoxWindow,
  makeBushCluster,
  makeCafeTableSet,
  makeLeafyTree,
  makePottedPlant,
  makeRailingSegment,
  makeRearEasterEgg,
  makeRoundWindow,
  makeSmoothSlide,
  makeStepBlock,
  makeStripedAwningCanopy,
  resolveContainerMetrics,
} from '../parts/index';

function pickBlossomColor(accentHex: string): string {
  const c = new THREE.Color(accentHex);
  return c.r > c.b + 0.18 ? accentHex : '#FFFDF8';
}

export const buildAnnexSlideLayout: EngineLayoutFactory = (
  spec: TinySceneSpec,
  ctx: EngineBuildContext,
): THREE.Group => {
  const metrics = resolveContainerMetrics(spec.container, ctx.metrics);
  const group = new THREE.Group();
  group.name = 'layout_annex_slide';

  const thinOutline = createSharedOutlineMaterial(spec.palette.ink, ctx.uniforms, 0.72);
  const wallMat = createManagedMaterial({
    kind: 'toon',
    color: spec.palette.primary,
    uniforms: ctx.uniforms,
    paletteRole: 'primary',
  });
  const woodMat = createManagedMaterial({
    kind: 'toon',
    color: spec.palette.secondary,
    uniforms: ctx.uniforms,
    paletteRole: 'secondary',
  });
  const darkWoodMat = createManagedMaterial({
    kind: 'toon',
    color: '#7D5638',
    uniforms: ctx.uniforms,
  });
  const accentMat = createManagedMaterial({
    kind: 'toon',
    color: spec.palette.accent,
    uniforms: ctx.uniforms,
    paletteRole: 'accent',
  });

  group.add(makeRearEasterEgg(spec, metrics, ctx, thinOutline));

  // 1. Left annex + wooden terrace + 3-sided railing
  const la = A.leftAnnex;
  const leftAnnex = new THREE.Mesh(new THREE.BoxGeometry(la.w, la.h, la.d), wallMat);
  leftAnnex.position.copy(isoPos(la.r, la.h * 0.5, la.f));
  leftAnnex.rotation.y = Math.PI / 4;
  attachOutline(leftAnnex, thinOutline);
  group.add(leftAnnex);

  const leftDeck = new THREE.Mesh(new THREE.BoxGeometry(la.w + 0.02, 0.018, la.d + 0.02), woodMat);
  leftDeck.position.copy(isoPos(la.r, la.deckY - 0.009, la.f));
  leftDeck.rotation.y = Math.PI / 4;
  attachOutline(leftDeck, thinOutline);
  group.add(leftDeck);

  const lRailFront = makeRailingSegment(0.18, 0.042, darkWoodMat, thinOutline);
  lRailFront.position.copy(isoPos(la.r, la.deckY, la.f + 0.078));
  lRailFront.rotation.y = Math.PI / 4;
  group.add(lRailFront);
  const lRailLeft = makeRailingSegment(0.16, 0.042, darkWoodMat, thinOutline);
  lRailLeft.position.copy(isoPos(la.r - 0.087, la.deckY, la.f));
  lRailLeft.rotation.y = Math.PI / 4 + Math.PI / 2;
  group.add(lRailLeft);
  const lRailBack = makeRailingSegment(0.18, 0.042, darkWoodMat, thinOutline);
  lRailBack.position.copy(isoPos(la.r, la.deckY, la.f - 0.078));
  lRailBack.rotation.y = Math.PI / 4;
  group.add(lRailBack);

  const leftWin = makeBoxWindow(0.082, 0.06, '#5C4332', ctx, thinOutline);
  leftWin.position.copy(isoPos(la.r, 0.06, la.f + 0.078));
  leftWin.rotation.y = Math.PI / 4;
  group.add(leftWin);
  ctx.registerMoodTarget?.(leftWin);

  const leftPot = makePottedPlant(0.72, ctx, thinOutline);
  leftPot.position.copy(isoPos(la.r - 0.045, la.deckY, la.f - 0.04));
  group.add(leftPot);

  // 2. Right annex + wide wooden deck + railing (open in front for stairs & slide)
  const ra = A.rightAnnex;
  const rightLow = new THREE.Mesh(new THREE.BoxGeometry(ra.w, ra.h, ra.d), wallMat);
  rightLow.position.copy(isoPos(ra.r, ra.h * 0.5, ra.f));
  rightLow.rotation.y = Math.PI / 4;
  attachOutline(rightLow, thinOutline);
  group.add(rightLow);

  const rightDeck = new THREE.Mesh(new THREE.BoxGeometry(ra.w + 0.02, 0.018, ra.d + 0.02), woodMat);
  rightDeck.position.copy(isoPos(ra.r, ra.deckY - 0.009, ra.f));
  rightDeck.rotation.y = Math.PI / 4;
  attachOutline(rightDeck, thinOutline);
  group.add(rightDeck);

  const rRailRight = makeRailingSegment(0.19, 0.044, darkWoodMat, thinOutline);
  rRailRight.position.copy(isoPos(ra.r + 0.112, ra.deckY, ra.f));
  rRailRight.rotation.y = Math.PI / 4 + Math.PI / 2;
  group.add(rRailRight);
  const rRailBack = makeRailingSegment(0.23, 0.044, darkWoodMat, thinOutline);
  rRailBack.position.copy(isoPos(ra.r, ra.deckY, ra.f - 0.092));
  rRailBack.rotation.y = Math.PI / 4;
  group.add(rRailBack);

  const rightGlass = makeBoxWindow(0.088, 0.075, '#4A382C', ctx, thinOutline);
  rightGlass.position.copy(isoPos(ra.r + 0.112, 0.062, ra.f));
  rightGlass.rotation.y = Math.PI / 4 + Math.PI / 2;
  group.add(rightGlass);
  ctx.registerMoodTarget?.(rightGlass);

  // 3. Upper-right cantilevered mini balcony + 3-sided railing + diagonal brackets
  const ud = A.upperDeck;
  const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(ud.w, 0.016, ud.d), woodMat);
  upperDeck.position.copy(isoPos(ud.r, ud.y, ud.f));
  upperDeck.rotation.y = Math.PI / 4;
  attachOutline(upperDeck, thinOutline);
  group.add(upperDeck);

  for (const fOff of [-0.03, 0.03] as const) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.014, 0.014), darkWoodMat);
    strut.position.copy(isoPos(ud.r - 0.03, ud.y - 0.028, ud.f + fOff));
    strut.rotation.order = 'YXZ';
    strut.rotation.y = Math.PI / 4;
    strut.rotation.z = 0.65;
    attachOutline(strut, thinOutline);
    group.add(strut);
  }

  const uRailF = makeRailingSegment(0.145, 0.038, darkWoodMat, thinOutline);
  uRailF.position.copy(isoPos(ud.r, ud.y + 0.008, ud.f + 0.056));
  uRailF.rotation.y = Math.PI / 4;
  group.add(uRailF);
  const uRailR = makeRailingSegment(0.115, 0.038, darkWoodMat, thinOutline);
  uRailR.position.copy(isoPos(ud.r + 0.07, ud.y + 0.008, ud.f));
  uRailR.rotation.y = Math.PI / 4 + Math.PI / 2;
  group.add(uRailR);
  const uRailB = makeRailingSegment(0.145, 0.038, darkWoodMat, thinOutline);
  uRailB.position.copy(isoPos(ud.r, ud.y + 0.008, ud.f - 0.055));
  uRailB.rotation.y = Math.PI / 4;
  group.add(uRailB);

  const upperPot = makePottedPlant(0.58, ctx, thinOutline);
  upperPot.position.copy(isoPos(ud.r + 0.04, ud.y + 0.008, ud.f - 0.025));
  group.add(upperPot);

  // Side round windows kept strictly outside FRONT_HERO_SAFE_ZONE (+65 deg flank)
  [0.5, 0.7].forEach((frac, idx) => {
    const surf = cupSurfaceTransform(metrics, Math.PI / 4 + 1.14, metrics.height * frac, 0.009);
    const rw = makeRoundWindow(0.031, '#6B4F3B', ctx, thinOutline);
    rw.name = `cup_round_window_${idx}`;
    rw.userData.cupAttachment = true;
    rw.position.copy(surf.position);
    rw.rotation.order = 'YXZ';
    rw.rotation.y = surf.rotationY;
    rw.rotation.x = surf.rotationX;
    group.add(rw);
    ctx.registerMoodTarget?.(rw);
  });

  // 4. Concrete 5-step stairs
  const stairStepTops: THREE.Vector3[] = [];
  for (let s = 0; s < A.stairCount; s++) {
    const t = s / (A.stairCount - 1);
    const h = 0.132 - t * 0.104;
    const f = A.stairStartF + s * A.stairStepF;
    const st = makeStepBlock(0.072, h, 0.036, '#D2D8DD', '#79828A', spec.palette.ink, ctx, thinOutline, '+z');
    st.position.copy(isoPos(A.stairR, h * 0.5, f));
    st.rotation.y = Math.PI / 4;
    group.add(st);
    stairStepTops.push(isoPos(A.stairR, h, f));
  }

  // 5. Smooth continuous chute slide derived directly from A.slideTop/Mid/Bot
  const slideTop = new THREE.Vector3(...A.slideTop);
  const slideMid = new THREE.Vector3(...A.slideMid);
  const slideBot = new THREE.Vector3(...A.slideBot);
  const slideCurve = new THREE.CatmullRomCurve3([slideTop, slideMid, slideBot]);
  const railSideHex = `#${new THREE.Color(spec.palette.accent).lerp(new THREE.Color('#1B2D3E'), 0.28).getHexString()}`;
  const railSideMat = createManagedMaterial({
    kind: 'toon',
    color: railSideHex,
    uniforms: ctx.uniforms,
  });
  const slideGroup = makeSmoothSlide(slideCurve, accentMat, railSideMat, thinOutline, 0.068);
  group.add(slideGroup);

  // 6. Front wooden door
  const doorSurf = cupSurfaceTransform(metrics, Math.PI / 4, 0.054, 0.01);
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.104, 0.024), darkWoodMat);
  doorFrame.name = 'front_door';
  doorFrame.position.copy(doorSurf.position);
  doorFrame.rotation.order = 'YXZ';
  doorFrame.rotation.y = Math.PI / 4;
  attachOutline(doorFrame, thinOutline);
  group.add(doorFrame);

  const doorGlass = makeBoxWindow(0.054, 0.058, '#4A3325', ctx, thinOutline, true);
  doorGlass.name = 'front_door_glass';
  doorGlass.position.set(0, 0.012, 0.014);
  doorFrame.add(doorGlass);
  ctx.registerMoodTarget?.(doorGlass);

  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.007, 8, 8),
    createManagedMaterial({
      kind: 'toon',
      color: '#F2C94C',
      uniforms: ctx.uniforms,
      receiveSnow: false,
    }),
  );
  knob.position.set(0.036, -0.008, 0.016);
  doorFrame.add(knob);

  for (let s = 0; s < 2; s++) {
    const h = s === 0 ? 0.03 : 0.016;
    const ds = makeStepBlock(
      0.12 - s * 0.008,
      h,
      0.04,
      '#D2D8DD',
      '#79828A',
      spec.palette.ink,
      ctx,
      thinOutline,
      '+z',
    );
    ds.position.copy(isoPos(0, h * 0.5, metrics.bottomRadius + 0.038 + s * 0.032));
    ds.rotation.y = Math.PI / 4;
    group.add(ds);
  }

  for (const side of [-1, 1] as const) {
    const p = makePottedPlant(0.74, ctx, thinOutline);
    p.position.copy(isoPos(side * 0.095, 0, metrics.bottomRadius + 0.036));
    group.add(p);
  }

  // 7. A-frame signboard
  const signboard = makeAFrameSignboard(spec, ctx, thinOutline);
  signboard.position.copy(isoPos(A.signboard.r, 0, A.signboard.f));
  signboard.rotation.y = Math.PI / 4 + 0.28;
  group.add(signboard);

  // 8. Lush 3D greenery and spaced roasted coffee-bean pebbles
  const rearBushL = makeBushCluster(1.25, '#68B447', ctx, thinOutline);
  rearBushL.position.copy(isoPos(-0.24, 0, -0.22));
  group.add(rearBushL);
  const rearBushR = makeBushCluster(1.15, '#5FA83E', ctx, thinOutline);
  rearBushR.position.copy(isoPos(0.24, 0, -0.26));
  group.add(rearBushR);
  const rightPlant = makePottedPlant(0.68, ctx, thinOutline, '#D97A4A', '#6BBF59');
  rightPlant.position.copy(isoPos(ra.r + 0.065, ra.deckY, ra.f - 0.045));
  group.add(rightPlant);
  const leftPlant2 = makePottedPlant(0.92, ctx, thinOutline, '#D97A4A', '#7AD068');
  leftPlant2.position.copy(isoPos(-0.4, 0, -0.02));
  group.add(leftPlant2);

  const beanMat = createManagedMaterial({ kind: 'toon', color: '#6E3F22', uniforms: ctx.uniforms });
  for (const [rx, rz, rot] of [
    [-0.02, 0.31, 0.4],
    [0.14, 0.38, -0.6],
    [0.32, 0.35, 0.9],
    [-0.29, 0.16, -0.3],
  ] as const) {
    const bean = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 6), beanMat);
    bean.scale.set(1.25, 0.65, 0.9);
    bean.position.copy(isoPos(rx, 0.008, rz));
    bean.rotation.y = rot;
    attachOutline(bean, thinOutline);
    group.add(bean);
  }

  const slideReturnPath: THREE.Vector3[] = [
    isoPos(0.235, 0.0, 0.375),
    isoPos(A.stairR, 0.0, 0.32),
    ...stairStepTops.reverse(),
    isoPos(0.305, ra.deckY, 0.095),
    slideTop.clone(),
  ];
  ctx.registerSlidePath?.(slideCurve, slideReturnPath);

  return group;
};

function createCurvedStairLayoutFactory(layoutId: string): EngineLayoutFactory {
  return (spec: TinySceneSpec, ctx: EngineBuildContext): THREE.Group => {
    const metrics = resolveContainerMetrics(spec.container, ctx.metrics);
    const group = new THREE.Group();
    group.name = `layout_${layoutId}`;

    const thinOutline = createSharedOutlineMaterial(spec.palette.ink, ctx.uniforms, 0.72);
    const wallMat = createManagedMaterial({
      kind: 'toon',
      color: spec.palette.primary,
      uniforms: ctx.uniforms,
      paletteRole: 'primary',
    });
    const woodMat = createManagedMaterial({
      kind: 'toon',
      color: spec.palette.secondary,
      uniforms: ctx.uniforms,
      paletteRole: 'secondary',
    });
    const darkWoodMat = createManagedMaterial({
      kind: 'toon',
      color: '#7D5638',
      uniforms: ctx.uniforms,
    });

    group.add(makeRearEasterEgg(spec, metrics, ctx, thinOutline));

    // 1. Compact front storefront box + mullioned window + geometry-striped awning
    const shop = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.114, 0.092), wallMat);
    shop.position.copy(isoPos(-0.02, 0.057, metrics.bottomRadius + 0.022));
    shop.rotation.y = Math.PI / 4;
    attachOutline(shop, thinOutline);
    group.add(shop);

    const shopWin = makeBoxWindow(0.14, 0.074, '#8C5B3E', ctx, thinOutline, true);
    shopWin.position.set(0, 0.002, 0.048);
    shop.add(shopWin);
    ctx.registerMoodTarget?.(shopWin);

    const awningGroup = makeStripedAwningCanopy(0.228, 0.086, spec, ctx, thinOutline, 6);
    awningGroup.name = 'storefront_awning';
    awningGroup.position.copy(isoPos(-0.02, 0.126, metrics.bottomRadius + 0.068));
    awningGroup.rotation.y = Math.PI / 4;
    group.add(awningGroup);
    ctx.registerMoodTarget?.(awningGroup);

    for (let s = 0; s < 2; s++) {
      const h = s === 0 ? 0.03 : 0.016;
      const es = makeStepBlock(
        0.18 - s * 0.008,
        h,
        0.044,
        '#F5CCA0',
        '#B57C47',
        spec.palette.ink,
        ctx,
        thinOutline,
        '+z',
      );
      es.position.copy(isoPos(-0.02, h * 0.5, metrics.bottomRadius + 0.088 + s * 0.036));
      es.rotation.y = Math.PI / 4;
      group.add(es);
    }

    // 2. Flush round porthole window on upper-right flank
    const winSurf = cupSurfaceTransform(metrics, Math.PI / 4 + 1.08, metrics.height * 0.64, 0.011);
    const roundWin = makeRoundWindow(0.036, '#C98D54', ctx, thinOutline);
    roundWin.name = 'cup_round_window';
    roundWin.userData.cupAttachment = true;
    roundWin.position.copy(winSurf.position);
    roundWin.rotation.order = 'YXZ';
    roundWin.rotation.y = winSurf.rotationY;
    roundWin.rotation.x = winSurf.rotationX;
    group.add(roundWin);
    ctx.registerMoodTarget?.(roundWin);

    // 3. Curved 9-step spiral staircase sweeping clockwise around screen-right
    const railPts: THREE.Vector3[] = [];
    const skirtMat = createManagedMaterial({ kind: 'toon', color: '#F3DEC5', uniforms: ctx.uniforms });
    for (let i = 0; i < C.stepCount; i++) {
      const t = i / (C.stepCount - 1);
      const theta = C.startTheta + t * (C.endTheta - C.startTheta);
      const y = 0.016 + t * 0.186;
      const cupR = metrics.bottomRadius + (metrics.topRadius - metrics.bottomRadius) * (y / metrics.height);
      const stairR = cupR + 0.062;
      const step = makeStepBlock(
        0.058,
        0.022,
        0.092,
        '#F5CCA0',
        '#B57C47',
        spec.palette.ink,
        ctx,
        thinOutline,
        '-x',
      );
      step.name = `spiral_step_${i}`;
      step.position.set(Math.sin(theta) * stairR, y, Math.cos(theta) * stairR);
      step.rotation.y = theta;
      group.add(step);

      const skirtH = Math.max(0.01, y - 0.01);
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.048, skirtH, 0.078), skirtMat);
      skirt.position.set(Math.sin(theta) * stairR, skirtH * 0.5, Math.cos(theta) * stairR);
      skirt.rotation.y = theta;
      group.add(skirt);

      const outerR = stairR + 0.042;
      const px = Math.sin(theta) * outerR;
      const pz = Math.cos(theta) * outerR;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.052, 0.011), darkWoodMat);
      post.position.set(px, y + 0.036, pz);
      attachOutline(post, thinOutline);
      group.add(post);
      railPts.push(new THREE.Vector3(px, y + 0.064, pz));
    }

    const handrail = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 18, 0.009, 6, false),
      darkWoodMat,
    );
    attachOutline(handrail, thinOutline);
    group.add(handrail);

    // Supported upper balcony landing
    const balcX = Math.sin(C.balcTheta) * C.balcRadius;
    const balcZ = Math.cos(C.balcTheta) * C.balcRadius;
    const upperBalcony = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.074, 0.024, 18), woodMat);
    upperBalcony.position.set(balcX, C.balcY, balcZ);
    attachOutline(upperBalcony, thinOutline);
    group.add(upperBalcony);

    for (const [dx, dz] of [
      [0.045, 0.03],
      [0.045, -0.04],
    ] as const) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, C.balcY, 8), darkWoodMat);
      pillar.position.set(balcX + dx, C.balcY * 0.5, balcZ + dz);
      attachOutline(pillar, thinOutline);
      group.add(pillar);
    }
    for (let i = 0; i <= 4; i++) {
      const a = C.endTheta - 0.5 + (i / 4) * 1.4;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.046, 0.01), darkWoodMat);
      post.position.set(balcX + Math.sin(a) * 0.068, C.balcY + 0.034, balcZ + Math.cos(a) * 0.068);
      attachOutline(post, thinOutline);
      group.add(post);
    }

    // 4. Left hanging bracket signboard
    const hangTheta = Math.PI / 4 - 0.98;
    const armSurf = cupSurfaceTransform(metrics, hangTheta, metrics.height * 0.72, 0.03);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.012), darkWoodMat);
    arm.position.copy(armSurf.position);
    arm.rotation.y = Math.PI / 4;
    attachOutline(arm, thinOutline);
    group.add(arm);

    const hangVariant = spec.topper?.type === 'cream_mountain' ? 'cream' : 'flat';
    const hangLabel = spec.surfaces.signboard?.textCanvas?.title ?? 'CAFE';
    const hangTex = createHangingDrinkTexture(
      spec.palette.primary,
      spec.palette.accent,
      spec.palette.ink,
      hangVariant,
      hangLabel,
    );
    if (hangTex) ctx.registerTexture?.(hangTex);
    const signFaceMat = createManagedMaterial({
      kind: 'toon',
      color: hangTex ? '#FFFFFF' : spec.palette.accent,
      map: hangTex,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.9,
      receiveSnow: false,
      paletteRole: hangTex ? undefined : 'accent',
    });
    const hangSign = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.092, 0.014), [
      darkWoodMat,
      darkWoodMat,
      darkWoodMat,
      darkWoodMat,
      signFaceMat,
      signFaceMat,
    ]);
    const signSurf = cupSurfaceTransform(metrics, hangTheta, metrics.height * 0.58, 0.072);
    hangSign.name = 'cup_hanging_sign';
    hangSign.userData.cupAttachment = true;
    hangSign.position.copy(signSurf.position);
    hangSign.rotation.y = Math.PI / 4;
    attachOutline(hangSign, thinOutline);
    group.add(hangSign);

    for (const dx of [-0.022, 0.022] as const) {
      const link = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.02, 0.007), darkWoodMat);
      link.position.copy(signSurf.position).add(isoPos(dx, 0.052, 0));
      link.rotation.y = Math.PI / 4;
      group.add(link);
    }

    // 5. Front-left café patio: striped umbrella + round wood table + 2 chairs
    const patioPos = isoPos(C.patio.r, 0, C.patio.f);
    const umbrella = new THREE.Group();
    umbrella.position.set(patioPos.x, 0.165, patioPos.z);
    const umbSegCount = 8;
    const umbAngle = (Math.PI * 2) / umbSegCount;
    const umbMats = [
      createManagedMaterial({
        kind: 'toon',
        color: spec.palette.awning[0],
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.65,
        paletteRole: 'awning0',
      }),
      createManagedMaterial({
        kind: 'toon',
        color: spec.palette.awning[1],
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.65,
        paletteRole: 'awning1',
      }),
    ];
    for (let i = 0; i < umbSegCount; i++) {
      const wedge = new THREE.Mesh(
        new THREE.ConeGeometry(0.105, 0.048, 2, 1, false, i * umbAngle, umbAngle),
        umbMats[i % 2],
      );
      attachOutline(wedge, thinOutline);
      umbrella.add(wedge);
    }
    group.add(umbrella);
    ctx.registerMoodTarget?.(umbrella);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.158, 8), darkWoodMat);
    pole.position.set(patioPos.x, 0.079, patioPos.z);
    group.add(pole);

    const tableSet = makeCafeTableSet(ctx, thinOutline);
    tableSet.position.copy(patioPos);
    tableSet.rotation.y = Math.PI / 4;
    group.add(tableSet);

    // 6. A-frame signboard
    const signboard = makeAFrameSignboard(spec, ctx, thinOutline);
    signboard.position.copy(isoPos(C.signboard.r, 0, C.signboard.f));
    signboard.rotation.y = Math.PI / 4 - 0.12;
    group.add(signboard);

    // 7. Lush 3D greenery & front diamond flower planters
    const blossomHex = pickBlossomColor(spec.palette.accent);
    const leftTree = makeLeafyTree(1.08, '#7CC452', ctx, thinOutline, blossomHex);
    leftTree.position.copy(isoPos(-0.34, 0, -0.09));
    group.add(leftTree);

    const rearBush = makeBushCluster(1.25, '#72B84A', ctx, thinOutline, blossomHex);
    rearBush.position.copy(isoPos(0.05, 0, -0.34));
    group.add(rearBush);

    const rightBackBush = makeBushCluster(0.9, '#7CC452', ctx, thinOutline, '#FFFFFF');
    rightBackBush.position.copy(isoPos(0.39, 0, 0.04));
    group.add(rightBackBush);

    const leftFrontBush = makeBushCluster(0.75, '#85CC5B', ctx, thinOutline, blossomHex);
    leftFrontBush.position.copy(isoPos(-0.37, 0, 0.08));
    group.add(leftFrontBush);

    const bedMat = createManagedMaterial({ kind: 'toon', color: '#8FD06B', uniforms: ctx.uniforms });
    for (const [rx, rz] of [
      [-0.13, 0.42],
      [0.11, 0.42],
    ] as const) {
      const bed = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.055), bedMat);
      bed.position.copy(isoPos(rx, 0.011, rz));
      bed.rotation.y = Math.PI / 4 + (rx < 0 ? -Math.PI / 4 : Math.PI / 4);
      attachOutline(bed, thinOutline);
      group.add(bed);
      const blossom = new THREE.Mesh(
        new THREE.SphereGeometry(0.014, 8, 6),
        createManagedMaterial({ kind: 'toon', color: blossomHex, uniforms: ctx.uniforms }),
      );
      blossom.position.copy(isoPos(rx, 0.026, rz));
      group.add(blossom);
    }

    // 8. Rooftop cream balcony deck + railing + mint leaves gated strictly to curved_stair_cream + cream_mountain
    if (layoutId === 'curved_stair_cream' && spec.topper?.type === 'cream_mountain') {
      const r = metrics.topRadius;
      const balconyCenter = C.roofBalconyCenter;
      const balconyGroup = new THREE.Group();
      balconyGroup.name = 'cream_balcony';
      balconyGroup.position.y = metrics.topY;

      const railR = r * 1.02;
      const arcStart = balconyCenter - 0.58;
      const arcSpan = 1.16;
      const deckY = 0.022;
      const railH = 0.052;
      const floorPad = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 1.01, r * 1.01, 0.01, 20, 1, false, arcStart, arcSpan),
        woodMat,
      );
      floorPad.name = 'cream_balcony_deck';
      floorPad.position.y = deckY;
      balconyGroup.add(floorPad);

      const posts = 6;
      for (let i = 0; i <= posts; i++) {
        const a = arcStart + (i / posts) * arcSpan;
        const px = Math.sin(a) * railR;
        const pz = Math.cos(a) * railR;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.012, railH, 0.012), woodMat);
        post.position.set(px, deckY + railH * 0.5, pz);
        post.rotation.y = a;
        attachOutline(post, thinOutline);
        balconyGroup.add(post);

        if (i < posts) {
          const a2 = arcStart + ((i + 1) / posts) * arcSpan;
          const p1 = new THREE.Vector3(px, 0, pz);
          const p2 = new THREE.Vector3(Math.sin(a2) * railR, 0, Math.cos(a2) * railR);
          const segLen = p1.distanceTo(p2) + 0.008;
          const mid = p1.clone().add(p2).multiplyScalar(0.5);
          const yaw = Math.atan2(p2.x - p1.x, p2.z - p1.z);

          const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.011, segLen), woodMat);
          topBar.position.set(mid.x, deckY + railH, mid.z);
          topBar.rotation.y = yaw;
          attachOutline(topBar, thinOutline);
          balconyGroup.add(topBar);

          const midBar = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.008, segLen), woodMat);
          midBar.position.set(mid.x, deckY + railH * 0.5, mid.z);
          midBar.rotation.y = yaw;
          balconyGroup.add(midBar);
        }
      }

      const leafMat = createManagedMaterial({ kind: 'toon', color: '#7BC950', uniforms: ctx.uniforms });
      for (const [ang, tilt] of [
        [arcStart - 0.12, 0.45],
        [arcStart + arcSpan + 0.12, -0.45],
      ] as const) {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), leafMat);
        leaf.scale.set(1.3, 0.55, 0.8);
        leaf.position.set(Math.sin(ang) * (r * 0.94), 0.078, Math.cos(ang) * (r * 0.94));
        leaf.rotation.set(0.3, ang, tilt);
        attachOutline(leaf, thinOutline);
        balconyGroup.add(leaf);
      }

      group.add(balconyGroup);
    }

    ctx.registerSlidePath?.(null, null);
    return group;
  };
}

export const buildCurvedStairCreamLayout: EngineLayoutFactory =
  createCurvedStairLayoutFactory('curved_stair_cream');

export const buildCurvedStairFlatLayout: EngineLayoutFactory =
  createCurvedStairLayoutFactory('curved_stair_flat');

export const DRINK_LAYOUTS: Record<string, EngineLayoutFactory> = {
  annex_slide: buildAnnexSlideLayout,
  curved_stair_cream: buildCurvedStairCreamLayout,
  curved_stair_flat: buildCurvedStairFlatLayout,
};
