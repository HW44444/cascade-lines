/* Cascade Lines — scanned assets, the materials they wear, and cascaded shadows.
 *
 * Everything here is optional. If the textures do not arrive (offline copy,
 * blocked host) G.scanOK stays false and the world falls back to the plain
 * cone trees and dodecahedron rocks it has always had. Sources and licences
 * are in assets/CREDITS.md; the build scripts are in tools/. */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;
  if (!T) return;                                  /* main.js reports a missing library */

  /* ---------------- shared textures ---------------- */
  /* One copy for the life of the page. Runs load and unload constantly and
     none of these depend on the run, so the world never owns or frees them. */
  const TEX = {}, FILES = { snowNH: ['snow-nh', 1], rock: ['rock', 1], rockNH: ['rock-nh', 1], bark: ['bark', 1], barkN: ['bark-n', 1], fabricN: ['fabric-n', 1], skin: ['skin', 0], pine: ['pine', 0] };
  G.scanOK = false; G.TEX = TEX;
  G.loadScans = function () {
    if (G._scanP) return G._scanP;
    const L = new T.TextureLoader();
    return (G._scanP = Promise.all(Object.keys(FILES).map((k) => new Promise((ok, no) => {
      const [f, rep] = FILES[k];
      TEX[k] = L.load('assets/' + f + '.webp', ok, undefined, no);
      if (rep) TEX[k].wrapS = TEX[k].wrapT = T.RepeatWrapping;
      TEX[k].anisotropy = 4;
    }))).then(() => { G.scanOK = true; return true; }, () => { G.scanOK = false; return false; }));
  };
  const bytes = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
  G.b64 = bytes;

  /* Shared by every material that has to know where the sun is. The world
     fills these in when it is built. */
  const U = (G.sunU = { uSun: { value: new T.Vector3(0, 1, 0) }, uSunCol: { value: new T.Color(1, 1, 1) }, uTime: { value: 0 }, uEye: { value: new T.Vector3() } });

  /* ---------------- cascaded shadow maps ----------------
     One sun, three shadow maps: a tight one round the rider, a middle one down
     the near slope, and a wide one for the hillside. three r128 has no such
     thing, but it will happily draw a shadow map for a light that gives no
     light - so the scene holds the real sun plus two black ones that only exist
     to have their maps drawn, and the chunks below replace "each light with its
     own shadow" by "the first light, with whichever map covers this point best".
     Done in the shared chunks, every built-in material gets it, Lambert too. */
  const C = T.ShaderChunk;
  {
    const at = C.shadowmap_pars_fragment.lastIndexOf('#endif');
    C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.slice(0, at) + `
	#if NUM_DIR_LIGHT_SHADOWS == 3
		#define CSM_GET(i) getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] )
		float csmEdge( vec4 c ) { vec3 d = abs( c.xyz / c.w - 0.5 ) * 2.0; return max( d.x, max( d.y, d.z ) ); }
		/* the finest map that covers the point, cross-faded over its last tenth
		   so the seam between two resolutions never shows as a line */
		float csmShadow() {
			float e0 = csmEdge( vDirectionalShadowCoord[ 0 ] ), e1 = csmEdge( vDirectionalShadowCoord[ 1 ] ), e2 = csmEdge( vDirectionalShadowCoord[ 2 ] );
			if ( e0 < 0.84 ) return CSM_GET( 0 );
			float far = 1.0;
			if ( e1 < 0.97 ) {
				far = CSM_GET( 1 );
				if ( e1 > 0.85 ) far = mix( far, CSM_GET( 2 ), smoothstep( 0.85, 0.97, e1 ) );
			} else if ( e2 < 1.0 ) far = mix( CSM_GET( 2 ), 1.0, smoothstep( 0.85, 1.0, e2 ) );
			return e0 < 0.97 ? mix( CSM_GET( 0 ), far, smoothstep( 0.84, 0.97, e0 ) ) : far;
		}
	#endif
` + C.shadowmap_pars_fragment.slice(at);
    const dir = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';
    C.lights_fragment_begin = C.lights_fragment_begin.replace(dir, `#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct ) && defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 3
	getDirectionalDirectLightIrradiance( directionalLights[ 0 ], geometry, directLight );
	directLight.color *= receiveShadow ? csmShadow() : 1.0;
	RE_Direct( directLight, geometry, material, reflectedLight );
#elif ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )`);
    C.shadowmask_pars_fragment = C.shadowmask_pars_fragment.replace('float getShadowMask() {', `float getShadowMask() {
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 3
		return receiveShadow ? csmShadow() : 1.0;
	#endif`);
    G.csmPatched = C.lights_fragment_begin.indexOf('csmShadow()') > 0 && C.shadowmask_pars_fragment.indexOf('csmShadow()') > 0;
  }
  /* half-width, how far ahead of the rider it is centred, how far back the light
     sits, map size, refresh interval in frames, bias (in metres), normal bias */
  const CAS = [[11, 2, 60, 2048, 1, 0.03, 0.02], [58, 34, 150, 2048, 2, 0.12, 0.12], [250, 190, 600, 2048, 6, 0.6, 0.7]];
  class Cascades {
    constructor(scene, color, intensity, dir) {
      this.dir = dir; this.f = 0; this.lights = [];
      /* light-space axes, for snapping the map to whole texels: a map that
         slides by fractions of a texel makes every shadow edge crawl */
      this.ax = new T.Vector3(0, 1, 0).cross(dir).normalize(); this.ay = new T.Vector3().crossVectors(dir, this.ax).normalize();
      CAS.forEach(([hw, ahead, back, size, every, bias, nb], i) => {
        const l = new T.DirectionalLight(i ? 0x000000 : color, i ? 0 : intensity);
        l.castShadow = true; l.shadow.mapSize.set(size, size);
        const c = l.shadow.camera; c.left = c.bottom = -hw; c.right = c.top = hw; c.near = 1; c.far = back * 2.2;
        l.shadow.bias = -bias / (c.far - c.near); l.shadow.normalBias = nb; l.shadow.autoUpdate = every === 1;
        l.userData = { hw, ahead, back, size, every }; scene.add(l); scene.add(l.target); this.lights.push(l);
      });
    }
    update(p, fx, fz, force) {
      this.f++;
      this.lights.forEach((l, i) => {
        const u = l.userData;
        /* the wide maps barely change from frame to frame; take turns */
        if (!force && u.every > 1 && this.f % u.every !== i % u.every) return;
        const t = l.target.position.set(p.x + fx * u.ahead, p.y - u.ahead * 0.2, p.z + fz * u.ahead);
        const px = (u.hw * 2) / u.size, a = t.dot(this.ax), b = t.dot(this.ay);
        t.addScaledVector(this.ax, Math.round(a / px) * px - a).addScaledVector(this.ay, Math.round(b / px) * px - b);
        l.position.copy(t).addScaledVector(this.dir, u.back);
        l.updateMatrixWorld(); l.target.updateMatrixWorld();
        if (u.every > 1) l.shadow.needsUpdate = true;
      });
    }
    dispose() { for (const l of this.lights) if (l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; } }
  }
  G.Cascades = Cascades;

  /* ---------------- clearcoat flake paint ----------------
     Car paint, on helmets, topsheets, rails and chairs: a coloured base, metal
     flakes set in it at random tilts, and a hard clear lacquer on top. The
     lacquer is three's own clearcoat. The flakes are not a texture: each small
     cell of the surface gets its own facet, and flashes when that facet lines
     up between the eye and the sun, so they twinkle as you move past. The cell
     size follows the distance, because a real 1 mm flake is far below a pixel
     from the chase camera and would only ever average out to grey. */
  G.paint = function (o) {
    const m = new T.MeshPhysicalMaterial(Object.assign({ metalness: 0.42, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.8 }, o.mat || {}, { color: o.color || 0xffffff }));
    const amt = o.flake != null ? o.flake : 1;
    /* three keys its program cache on this function's source, which is the same
       for striped and plain paint */
    m.customProgramCacheKey = () => 'paint' + (o.stripe ? 1 : 0);
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uSun: U.uSun, uSunCol: U.uSunCol, uFlake: { value: amt }, uStripe: { value: new T.Color(o.stripe || 0) } });
      sh.vertexShader = 'varying vec3 vFP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vFP = position;');
      sh.fragmentShader = `varying vec3 vFP; uniform vec3 uSun; uniform vec3 uSunCol; uniform float uFlake; uniform vec3 uStripe;
        vec3 fH(vec3 p){ p = vec3(dot(p, vec3(127.1,311.7,74.7)), dot(p, vec3(269.5,183.3,246.1)), dot(p, vec3(113.5,271.9,124.6))); return fract(sin(p) * 43758.5453); }
        ` + sh.fragmentShader.replace('#include <color_fragment>', o.stripe ? '#include <color_fragment>\n float sx = abs(vFP.x); diffuseColor.rgb = mix(diffuseColor.rgb, uStripe, smoothstep(0.0265, 0.0255, sx) * smoothstep(0.0175, 0.0185, sx) + smoothstep(0.0125, 0.0115, sx));' : '#include <color_fragment>').replace('#include <tonemapping_fragment>', `
        {
          float px = max(length(dFdx(vFP)), length(dFdy(vFP))) + 1e-6;
          float k = exp2(floor(log2(0.6 / px))); k = min(k, 700.0);
          vec3 wN = inverseTransformDirection(normal, viewMatrix), V = inverseTransformDirection(normalize(vViewPosition), viewMatrix), H = normalize(V + uSun);
          vec3 r = fH(floor(vFP * k)), f = normalize(wN + (r - 0.5) * 1.1);
          float sunlit = clamp(dot(reflectedLight.directDiffuse, vec3(0.6)) * 4.0, 0.0, 1.0) * step(0.0, dot(wN, uSun));
          float spark = pow(max(dot(f, H), 0.0), 380.0) * step(0.45, r.x) * sunlit * 2.4;
          /* and the ones catching the sky rather than the sun: a fine grain */
          float grain = (pow(max(dot(f, V), 0.0), 26.0) - 0.35) * 0.16;
          vec3 tint = mix(vec3(1.0), diffuse, 0.35);
          gl_FragColor.rgb += (uSunCol * spark * tint + diffuse * grain) * uFlake;
        }
        #include <tonemapping_fragment>`);
    };
    return m;
  };

  /* ---------------- trees ----------------
     No free scan of a whole snowy conifer exists to use, so these are grown:
     a trunk in photo-scanned bark, with whorls of boughs each carrying a real
     photograph of a pine branch, long at the bottom and short at the top. */
  function boughs(seed) {
    const rnd = G.rng(seed), H = 6.4, pos = [], nor = [], uv = [], idx = [], shade = [];
    const v = new T.Vector3(), q = new T.Quaternion(), e = new T.Euler(0, 0, 0, 'YXZ'), n = new T.Vector3();
    const rows = 17;
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1), y = 0.95 + (H - 1.35) * Math.pow(t, 0.92);
      const L = G.lerp(1.72, 0.42, Math.pow(t, 0.85)) * (0.86 + rnd() * 0.24), cnt = t > 0.85 ? 4 : t > 0.5 ? 5 : 6, a0 = rnd() * 6.28;
      for (let k = 0; k < cnt; k++) {
        const yaw = a0 + (k / cnt) * Math.PI * 2 + (rnd() - 0.5) * 0.5, len = L * (0.8 + rnd() * 0.35), droop = G.lerp(0.42, -0.35, t) + (rnd() - 0.5) * 0.18, w = len * 0.78;
        /* two sheets in a shallow V along the bough: one flat sheet vanishes
           when you look along it, and most of these are seen edge-on */
        for (const roll of [0.62, -0.62]) {
          const b = pos.length / 3;
          for (let i = 0; i <= 2; i++) for (let s = -1; s <= 1; s += 2) {
            const u = i / 2;
            v.set(s * w * 0.5 * Math.cos(roll), s * w * 0.5 * Math.sin(roll), 0);
            v.y -= u * u * len * 0.16; v.z = -u * len;
            e.set(-droop, yaw, 0); q.setFromEuler(e); v.applyQuaternion(q);
            pos.push(v.x, v.y + y, v.z);
            /* lit like the outside of a cone, not like a sheet of card */
            n.set(v.x, 0.55 + 0.5 * u, v.z).normalize(); nor.push(n.x, n.y, n.z);
            uv.push(s * 0.5 + 0.5, u * 0.98 + 0.01); shade.push(G.lerp(0.34, 1, u));
          }
          idx.push(b, b + 1, b + 3, b, b + 3, b + 2, b + 2, b + 3, b + 5, b + 2, b + 5, b + 4);
        }
      }
    }
    for (let k = 0; k < 3; k++) {                    /* the leader */
      const a = (k * Math.PI) / 3, b = pos.length / 3, c = Math.cos(a) * 0.3, s = Math.sin(a) * 0.3;
      pos.push(-c, H - 0.75, -s, c, H - 0.75, s, -c, H + 0.35, -s, c, H + 0.35, s);
      for (let i = 0; i < 4; i++) { nor.push(0, 1, 0); shade.push(0.9); } uv.push(0, 0.3, 1, 0.3, 0, 1, 1, 1);
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    const nb = idx.length, tr = new T.CylinderGeometry(0.035, 0.2, H - 0.4, 9, 4, true); tr.translate(0, (H - 0.4) / 2 - 0.1, 0);
    const b = pos.length / 3, ta = tr.attributes;
    for (let i = 0; i < ta.position.count; i++) { pos.push(ta.position.getX(i), ta.position.getY(i), ta.position.getZ(i)); nor.push(ta.normal.getX(i), ta.normal.getY(i), ta.normal.getZ(i)); uv.push(ta.uv.getX(i) * 2, ta.uv.getY(i) * 5); shade.push(0.8); }
    for (let i = 0; i < tr.index.count; i++) idx.push(tr.index.getX(i) + b);
    tr.dispose();
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('aShade', new T.Float32BufferAttribute(shade, 1));
    g.setIndex(idx); g.addGroup(0, nb, 0); g.addGroup(nb, idx.length - nb, 1);
    return g;
  }
  const NOISE = `float nH(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
    float nN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
      return mix(mix(mix(nH(i),nH(i+vec3(1,0,0)),f.x),mix(nH(i+vec3(0,1,0)),nH(i+vec3(1,1,0)),f.x),f.y),mix(mix(nH(i+vec3(0,0,1)),nH(i+vec3(1,0,1)),f.x),mix(nH(i+vec3(0,1,1)),nH(i+vec3(1,1,1)),f.x),f.y),f.z); }\n`;
  /* Light through the needles. A bough between you and the sun does not go
     black, it glows: the light goes in one side, loses its blue and red to the
     leaf and comes out yellow-green, brightest when you look straight at the
     sun through it. Partly blocked by the rest of the tree, never wholly - a
     conifer is mostly gaps. directLight still holds the sun after three's
     lighting loop, shadow included, so this costs a dot product. */
  const GLOW = `
    #if NUM_DIR_LIGHTS > 0
    {
      vec3 vd = normalize(vViewPosition), ld = directionalLights[0].direction;
      float thru = pow(clamp(dot(vd, -normalize(ld + geometry.normal * 0.3)), 0.0, 1.0), 3.0);
      float side = clamp(-dot(geometry.normal, ld) * 0.5 + 0.35, 0.0, 1.0);
      float lum = dot(directLight.color, vec3(0.333)) / max(1e-4, dot(directionalLights[0].color, vec3(0.333)));
      vec3 leaf = pow(diffuseColor.rgb + 0.02, vec3(0.75)) * vec3(0.95, 1.12, 0.36);
      reflectedLight.directDiffuse += directionalLights[0].color * leaf * (thru * 1.35 + side * 0.24) * mix(0.3, 1.0, lum) * (1.0 - vSnow * 0.6);
    }
    #endif`;
  /* needles: cut-out, dusted with snow on top, thinned less as they shrink so
     distant trees do not go bald in the mipmaps */
  function needleMat(depth) {
    const m = depth ? new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: TEX.pine, alphaTest: 0.35, side: T.DoubleSide })
      : new T.MeshStandardMaterial({ map: TEX.pine, alphaTest: 0.35, side: T.DoubleSide, roughness: 0.95, metalness: 0 });
    if (depth) return m;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = 'attribute float aShade; varying float vShade; varying vec3 vWP; uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vShade = aShade; vWP = (instanceMatrix * vec4(position, 1.0)).xyz;
        { float a = uTime * 1.7 + vWP.x * 0.35 + vWP.z * 0.3; transformed.y += sin(a) * 0.018 * aShade * length(position.xz); transformed.x += sin(a * 0.6) * 0.004 * position.y; }`);
      sh.fragmentShader = 'varying float vShade; varying vec3 vWP; float vSnow = 0.0;\n' + NOISE + sh.fragmentShader
        .replace('#include <map_fragment>', `
          vec4 tx = texture2D(map, vUv); vec2 lv = max(abs(dFdx(vUv)), abs(dFdy(vUv))) * 512.0;
          tx.a *= 1.0 + max(0.0, log2(max(lv.x, lv.y))) * 0.28;
          diffuseColor *= tx;
          diffuseColor.rgb *= vec3(0.50, 0.62, 0.52) * vShade;
          { float s = nN(vWP * 2.3) * 0.62 + nN(vWP * 7.0) * 0.38;
            vSnow = smoothstep(0.5, 0.66, s) * smoothstep(0.42, 0.85, vShade);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.92, 0.98), vSnow * 0.9); }`)
        /* three flips the normal on back faces; these normals describe the tree,
           not the sheet, so both faces keep the same one */
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 geometryNormal = normal;')
        .replace('#include <lights_fragment_end>', GLOW + '\n#include <lights_fragment_end>');
    };
    return m;
  }

  /* Far trees are a picture of the near one, taken once at start-up from the
     same geometry and textures, on a card that turns to face whoever is looking
     - including the sun, when it is the shadow maps doing the looking. */
  const BILL = {
    begin: `#include <begin_vertex>
      vec3 iC = instanceMatrix[3].xyz; float iS = length(instanceMatrix[1].xyz);
      vec3 iR = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
      float iK = step(uCut, distance(iC.xz, uEye.xz));
      transformed = iC + (iR * position.x + vec3(0.0, position.y, 0.0)) * iS * iK;`,
    project: 'vec4 mvPosition = viewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;',
  };
  function billMat(tex, depth) {
    const m = depth ? new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: tex, alphaTest: 0.4 })
      : new T.MeshStandardMaterial({ map: tex, alphaTest: 0.4, roughness: 1, metalness: 0 });
    m.side = T.DoubleSide;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uEye = U.uEye; sh.uniforms.uCut = { value: NEAR - 7 };
      sh.vertexShader = 'uniform vec3 uEye; uniform float uCut;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', BILL.begin).replace('#include <project_vertex>', BILL.project)
        /* a card has one flat normal; give it a cylinder's, or a whole wood
           lights up and goes dark as one sheet */
        .replace('#include <defaultnormal_vertex>', 'vec3 iR0 = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0])); vec3 transformedNormal = normalize((viewMatrix * vec4(iR0 * position.x * 0.6 + vec3(0.0, 0.5, 0.0), 0.0)).xyz + vec3(0.0, 0.0, 0.55));')
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(transformed, 1.0);');
      sh.fragmentShader = 'float vSnow = 0.35;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `vec4 tx = texture2D(map, vUv); vec2 lv = max(abs(dFdx(vUv)), abs(dFdy(vUv))) * vec2(512.0, 512.0);
          tx.rgb /= max(tx.a, 0.05); tx.a *= 1.0 + max(0.0, log2(max(lv.x, lv.y))) * 0.3; diffuseColor *= tx;`)
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 geometryNormal = normal;')
        .replace('#include <lights_fragment_end>', GLOW + '\n#include <lights_fragment_end>');
    };
    return m;
  }

  /* ---------------- rocks ----------------
     A real photogrammetry boulder. Its own colour map was not published with
     it, so it wears a second scan, projected from three sides, greyed toward
     the andesite these mountains are made of, with snow lying wherever it is
     flat enough to hold. */
  function rockMat() {
    const m = new T.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uRock: { value: TEX.rock }, uRockN: { value: TEX.rockNH } });
      sh.vertexShader = 'varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vWP = (instanceMatrix * vec4(position, 1.0)).xyz; vWN = normalize(mat3(instanceMatrix) * (normal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz))));`);
      sh.fragmentShader = 'varying vec3 vWP; varying vec3 vWN; uniform sampler2D uRock; uniform sampler2D uRockN;\n' + NOISE + sh.fragmentShader
        .replace('#include <map_fragment>', `
          vec3 rN = normalize(vWN), rW = pow(abs(rN), vec3(4.0)); rW /= rW.x + rW.y + rW.z; vec3 rP = vWP * 0.42;
          vec3 rc = texture2D(uRock, rP.zy).rgb * rW.x + texture2D(uRock, rP.xz).rgb * rW.y + texture2D(uRock, rP.xy).rgb * rW.z;
          vec3 na = texture2D(uRockN, rP.zy).xyz, nb = texture2D(uRockN, rP.xz).xyz, nc = texture2D(uRockN, rP.xy).xyz;
          vec3 wn = normalize(rN + (vec3(0.0, na.yx * 2.0 - 1.0) * rW.x + vec3(nb.x * 2.0 - 1.0, 0.0, nb.y * 2.0 - 1.0) * rW.y + vec3(nc.xy * 2.0 - 1.0, 0.0) * rW.z) * 0.85);
          float cav = na.z * rW.x + nb.z * rW.y + nc.z * rW.z;
          rc = mix(rc, vec3(dot(rc, vec3(0.333))) * vec3(0.95, 1.0, 1.08), 0.62) * (0.7 + 0.75 * cav);
          float sn = smoothstep(0.5, 0.72, wn.y + (nN(vWP * 1.8) - 0.5) * 0.5 + (0.5 - cav) * 0.25);
          diffuseColor.rgb = mix(rc, vec3(0.93, 0.955, 1.0), sn);`)
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(mix(wn, rN, sn * 0.75), 0.0)).xyz);');
    };
    return m;
  }

  /* ---------------- library ---------------- */
  const NEAR = 66;                          /* m: inside this, real branches and the full scan */
  let LIB = null;
  function lib(renderer) {
    if (LIB) return LIB;
    const L = (LIB = {});
    L.tree = [boughs(11), boughs(29)];
    const bark = new T.MeshStandardMaterial({ map: TEX.bark, normalMap: TEX.barkN, roughness: 0.95, metalness: 0 });
    L.treeMat = [needleMat(false), bark]; L.treeDepth = needleMat(true);
    L.rock = G.SCAN_ROCK.map((o) => {
      const p = new Int16Array(bytes(o.p)), f = new Float32Array(p.length); for (let i = 0; i < p.length; i++) f[i] = p[i] / 32000;
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(f, 3)); g.setIndex(new T.BufferAttribute(new Uint16Array(bytes(o.i)), 1)); g.computeVertexNormals();
      return g;
    });
    L.rockMat = rockMat();
    /* photograph each tree */
    L.bill = L.tree.map((g) => {
      const rt = new T.WebGLRenderTarget(512, 1024, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter });
      const sc = new T.Scene(); sc.add(new T.HemisphereLight(0xffffff, 0xb8c4d6, 1.0));
      const im = new T.InstancedMesh(g, L.treeMat, 1); im.setMatrixAt(0, new T.Matrix4()); im.frustumCulled = false; sc.add(im);
      const cam = new T.OrthographicCamera(-1.75, 1.75, 6.9, -0.1, 0.1, 40); cam.position.set(0, 0, 20); cam.updateMatrixWorld();
      const rc = renderer.getRenderTarget(), cc = renderer.getClearColor(new T.Color()).clone(), ca = renderer.getClearAlpha(), sh = renderer.shadowMap.autoUpdate;
      renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(sc, cam);
      renderer.setRenderTarget(rc); renderer.setClearColor(cc, ca); renderer.shadowMap.autoUpdate = sh; im.dispose();
      return { mat: billMat(rt.texture, false), depth: billMat(rt.texture, true) };
    });
    const c = (L.card = new T.PlaneGeometry(3.5, 7.0)); c.translate(0, 3.4, 0);
    return L;
  }

  /* Scatter that swaps detail by distance. `near` is refilled as the rider
     moves; the far copies stay put in bands and drop out of the picture, in
     their vertex shader, wherever a near one has taken over. */
  G.ScanScatter = class {
    constructor(world) {
      const L = (this.L = lib(world.renderer)), run = world.run, scene = (this.scene = world.scene); this.world = world;
      this.bands = []; this.at = new T.Vector3(1e9, 0, 0); this.all = [];
      const M = new T.Matrix4(), q = new T.Quaternion(), p = new T.Vector3(), s = new T.Vector3(), e = new T.Euler(), up = new T.Vector3(0, 1, 0);
      const rnd = G.rng(run.seed ^ 0x5ca7);
      const trees = run.trees.map((t, i) => ({ t, v: i % 2, m: M.compose(p.set(t.X, t.Y, t.Z), q.setFromAxisAngle(up, t.rot), s.set(t.sc, t.sc, t.sc)).clone() }));
      /* the scan is a squat boulder; turn and stretch it so no two match */
      const rocks = run.rocks.map((r) => ({ t: r, m: M.compose(p.set(r.X, r.Y, r.Z), q.setFromEuler(e.set(-Math.PI / 2 + (rnd() - 0.5) * 0.9, r.rot, (rnd() - 0.5) * 0.9, 'YXZ')), s.set(r.sz * (1 + rnd() * 0.45), r.sz * (0.95 + rnd() * 0.3), r.sz * (1 + rnd() * 0.5))).clone() }));
      const put = (geo, mat, list, depth) => {
        /* own shell round shared buffers, so each band can be culled - by the
           camera and, three times over, by the shadow cascades */
        const g = new T.BufferGeometry(); g.userData.shell = true; for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(geo.index); geo.groups.forEach((o) => g.addGroup(o.start, o.count, o.materialIndex));
        const m = new T.InstancedMesh(g, mat, list.length), box = new T.Box3();
        list.forEach((o, i) => { m.setMatrixAt(i, o.m); box.expandByPoint(p.setFromMatrixPosition(o.m)); });
        g.boundingSphere = box.getBoundingSphere(new T.Sphere()); g.boundingSphere.radius += 14;
        m.castShadow = true; m.receiveShadow = true; if (depth) m.customDepthMaterial = depth;
        scene.add(m); this.all.push(m); return m;
      };
      const B = 90, by = {};
      trees.forEach((o) => { const k = Math.floor((o.t.s + G.S0) / B) + ':' + o.v; (by[k] = by[k] || []).push(o); });
      Object.keys(by).forEach((k) => { const [b, v] = k.split(':').map(Number), m = put(L.card, L.bill[v].mat, by[k], L.bill[v].depth); m.userData.s0 = b * B - G.S0; m.userData.s1 = m.userData.s0 + B; this.bands.push(m); });
      const rb = {}; rocks.forEach((o) => { const k = Math.floor(o.t.Z / 120); (rb[k] = rb[k] || []).push(o); });
      this.rockLo = Object.keys(rb).map((k) => { const m = put(L.rock[1], L.rockMat, rb[k]); m.userData.list = rb[k]; return m; });
      const dyn = (geo, mat, n, depth) => { const m = new T.InstancedMesh(geo, mat, Math.max(1, n)); m.count = 0; m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; if (depth) m.customDepthMaterial = depth; scene.add(m); this.all.push(m); return m; };
      this.trees = trees; this.rocks = rocks; this.MAX = 420;
      this.nearT = [0, 1].map((v) => dyn(L.tree[v], L.treeMat, trees.length ? this.MAX : 1, L.treeDepth));
      this.nearR = dyn(L.rock[0], L.rockMat, Math.min(rocks.length, 160));
    }
    update(eye) {
      U.uEye.value.copy(eye);
      if (this.at.distanceTo(eye) < 4) return;
      this.at.copy(eye); U.uEye.value.copy(eye);
      const R2 = NEAR * NEAR, n = [0, 0];
      for (const o of this.trees) {
        const dx = o.t.X - eye.x, dz = o.t.Z - eye.z; if (dx * dx + dz * dz > R2 || n[o.v] >= this.MAX) continue;
        this.nearT[o.v].setMatrixAt(n[o.v]++, o.m);
      }
      this.nearT.forEach((m, v) => { m.count = n[v]; m.instanceMatrix.needsUpdate = true; });
      let k = 0; const hide = _zero;
      const cap = this.nearR.instanceMatrix.count;
      for (const b of this.rockLo) {
        let ch = false;
        b.userData.list.forEach((o, i) => {
          const dx = o.t.X - eye.x, dz = o.t.Z - eye.z, inn = dx * dx + dz * dz < R2 * 0.6 && k < cap;
          if (inn) this.nearR.setMatrixAt(k++, o.m);
          if (inn !== !!o.inn) { o.inn = inn; b.setMatrixAt(i, inn ? hide : o.m); ch = true; }
        });
        if (ch) b.instanceMatrix.needsUpdate = true;
      }
      this.nearR.count = k; this.nearR.instanceMatrix.needsUpdate = true;
    }
    /* Free the shells but not the buffers inside them: those belong to the
       library, and three would delete them from the card along with the shell. */
    dispose() {
      for (const m of this.all) {
        this.scene.remove(m); m.dispose(); const g = m.geometry; if (!g.userData.shell) continue;
        for (const k of Object.keys(g.attributes)) g.deleteAttribute(k); g.setIndex(null); g.dispose();
      }
    }
  };
  const _zero = new T.Matrix4().makeScale(0, 0, 0);
})();
