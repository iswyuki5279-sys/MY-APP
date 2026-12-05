/* EXPERIMENT 3 — glass & marble in a single raw-GLSL raymarcher.
   Glass: two-interface refraction with per-channel IOR (chromatic aberration), Schlick fresnel,
   frosted mode via mip-biased lookups of a cached backdrop texture + micro-normal noise, caustic/shadow on backdrop.
   Marble: domain-warped fBM veins in object space, wrap diffuse + thickness-based subsurface glow, GGX gloss.
   Dynamic resolution keeps frame time in budget. */
(function () {
  'use strict';
  const st = { mat: 'glass', frost: false, variant: 'white', shape: 'blob', rotate: true };
  let cv, gl = null, prog, buf, tex, W = 0, H = 0, dpr = 1, scale = 1, err = null;
  let mouse = [-0.45, 0.55], light = [-0.45, 0.55], rx = 0.4, ry = 0.3, frost = 0, slow = 0, fast = 0;
  let seedOff = [0, 0, 0];

  const scene = {
    id: 'material', tab: 'ガラス＆大理石', name: 'マテリアル（ガラス & 大理石）',
    desc: '1枚のフラグメントシェーダーでSDFをレイマーチ。ガラスは入射・射出の2回屈折をRGBで別IORにして色収差、シュリック近似のフレネル反射、すりガラスはミップマップ化した背景テクスチャのLODバイアスで高速ぼかし。大理石はドメインワーピングした多層fBMで脈を作り、厚み推定による擬似サブサーフェス散乱とGGX鏡面光沢。マウス/タッチで光源が動きます。負荷に応じて内部解像度を自動調整。',
    controls: [
      { type: 'select', key: 'mat', label: '質感', value: 'glass', options: [['glass', 'ガラス'], ['marble', '大理石']] },
      { type: 'toggle', key: 'frost', label: 'すりガラス（フロスト）', value: false },
      { type: 'select', key: 'variant', label: '大理石の種類', value: 'white', options: [['white', '白（カラーラ）'], ['black', '黒（ネロ）'], ['emerald', 'エメラルド'], ['rose', 'ローズ']] },
      { type: 'select', key: 'shape', label: '形状', value: 'blob', options: [['sphere', '球'], ['box', '角丸立方体'], ['torus', 'トーラス'], ['blob', 'ブロブ']] },
      { type: 'toggle', key: 'rotate', label: '自転', value: true },
    ],
    init(stage) {
      cv = document.createElement('canvas');
      cv.style.display = 'none';
      stage.appendChild(cv);
      gl = cv.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: false });
      if (!gl) return;
      try {
        prog = Lab.GL.program(gl, VS, FS);
      } catch (e) {
        err = e;
        console.error(e);
      }
      buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      tex = gl.createTexture();
      const mv = (e) => {
        const r = cv.getBoundingClientRect();
        mouse = [((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1)];
      };
      cv.addEventListener('pointermove', mv);
      cv.addEventListener('pointerdown', mv);
    },
    show() { cv.style.display = 'block'; },
    hide() { cv.style.display = 'none'; },
    layout() {
      W = innerWidth; H = innerHeight; dpr = Math.min(Lab.dpr(), 1.5);
      applySize();
      return false;
    },
    build(seed) {
      const r = Lab.RNG(seed);
      seedOff = [r.range(-50, 50), r.range(-50, 50), r.range(-50, 50)];
      if (!gl) return;
      const c = makeBackdrop(seed);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    },
    set(k, v) { st[k] = v; },
    frame(t, dt) { frame(t, dt); },
  };
  Lab.register(scene);

  function applySize() {
    cv.width = Math.max(2, Math.round(W * dpr * scale));
    cv.height = Math.max(2, Math.round(H * dpr * scale));
  }

  /* seamless 1024² patterned backdrop (the thing glass refracts) */
  function makeBackdrop(seed) {
    const r = Lab.RNG(seed ^ 0xabc), S = 1024;
    const pals = [
      ['#f2e8cf', '#386641', '#6a994e', '#bc4749', '#f4a259'],
      ['#f6f7eb', '#0b132b', '#3a506b', '#5bc0be', '#e0a458'],
      ['#fff8f0', '#ffbe0b', '#fb5607', '#ff006e', '#3a86ff'],
      ['#e9d8a6', '#005f73', '#0a9396', '#ee9b00', '#ae2012'],
      ['#f1faee', '#e63946', '#a8dadc', '#457b9d', '#1d3557'],
      ['#fefae0', '#283618', '#606c38', '#dda15e', '#bc6c25'],
    ];
    const p = r.pick(pals);
    const c = Lab.canvas(S, S), x = c.getContext('2d');
    x.fillStyle = p[0];
    x.fillRect(0, 0, S, S);
    const per = 128;
    x.fillStyle = p[1];
    x.globalAlpha = 0.9;
    for (let i = -16; i < 16; i++) {
      const o = i * per;
      x.beginPath();
      x.moveTo(o, 0); x.lineTo(o + per / 2, 0); x.lineTo(o + per / 2 + S, S); x.lineTo(o + S, S);
      x.closePath();
      x.fill();
    }
    x.globalAlpha = 1;
    const style = r.int(0, 2);
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 8; i++) {
        const cx = 64 + i * 128, cy = 64 + j * 128;
        const col = p[2 + ((i + j) % 3)];
        x.fillStyle = col;
        x.strokeStyle = col;
        if (style === 0) {
          x.beginPath(); x.arc(cx, cy, 34, 0, 7); x.fill();
          x.fillStyle = p[0]; x.beginPath(); x.arc(cx, cy, 14, 0, 7); x.fill();
        } else if (style === 1) {
          x.save(); x.translate(cx, cy); x.rotate(((i + j) % 2) * 0.785); x.fillRect(-28, -28, 56, 56); x.restore();
        } else {
          x.lineWidth = 10; x.beginPath(); x.arc(cx, cy, 30, 0, 7); x.stroke();
        }
      }
    x.fillStyle = p[1];
    x.textBaseline = 'middle';
    const words = ['LUMEN', 'VITRUM', 'OPTICA', 'PRISMA', 'MARMOR', 'REFRACT'];
    for (let row = 0; row < 4; row++) {
      x.font = `900 ${row % 2 ? 54 : 34}px system-ui, Arial Black, sans-serif`;
      x.fillStyle = p[1 + (row % 4)];
      const w = r.pick(words) + ' · ';
      const ww = x.measureText(w).width;
      const reps = Math.max(1, Math.round(S / ww)), sx = S / (reps * ww);
      const y = 128 * (row * 2) + 128;
      x.save();
      x.scale(sx, 1);
      for (let i = 0; i < reps; i++) x.fillText(w, i * ww, y);
      x.restore();
    }
    // fine grid for visible distortion
    x.strokeStyle = 'rgba(0,0,0,0.18)';
    x.lineWidth = 2;
    x.beginPath();
    for (let i = 0; i <= S; i += 32) { x.moveTo(i, 0); x.lineTo(i, S); x.moveTo(0, i); x.lineTo(S, i); }
    x.stroke();
    return c;
  }

  function frame(t, dt) {
    if (!gl || err) return;
    // dynamic resolution: drop when frames are slow, recover when fast
    if (dt > 0.024) { slow++; fast = 0; } else if (dt < 0.0185) { fast++; slow = 0; }
    if (slow > 12 && scale > 0.5) { scale = Math.max(0.5, scale - 0.1); slow = 0; applySize(); }
    if (fast > 120 && scale < 1) { scale = Math.min(1, scale + 0.1); fast = 0; applySize(); }
    light[0] += (mouse[0] - light[0]) * Math.min(1, dt * 6);
    light[1] += (mouse[1] - light[1]) * Math.min(1, dt * 6);
    frost += ((st.frost ? 1 : 0) - frost) * Math.min(1, dt * 4);
    if (st.rotate) { rx += dt * 0.23; ry += dt * 0.31; }
    const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
    // R = Ry * Rx  (column-major mat3)
    const rot = new Float32Array([cy, 0, -sy, sy * sx, cx, cy * sx, sy * cx, -sx, cy * cx]);
    gl.viewport(0, 0, cv.width, cv.height);
    gl.useProgram(prog.p);
    const u = prog.u;
    gl.uniform2f(u.uRes, cv.width, cv.height);
    gl.uniform1f(u.uTime, t);
    gl.uniform3f(u.uLight, light[0] * 4.2, light[1] * 3.2 + 0.4, 3.2);
    gl.uniform1f(u.uMat, st.mat === 'glass' ? 0 : 1);
    gl.uniform1f(u.uFrost, frost);
    gl.uniform1f(u.uShape, { sphere: 0, box: 1, torus: 2, blob: 3 }[st.shape]);
    gl.uniform1f(u.uVar, { white: 0, black: 1, emerald: 2, rose: 3 }[st.variant]);
    gl.uniform3fv(u.uSeed, seedOff);
    gl.uniformMatrix3fv(u.uRot, false, rot);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(u.uBg, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const a = prog.a('p');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const VS = `attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}`;
  const FS = `precision highp float;
uniform vec2 uRes;uniform float uTime;uniform vec3 uLight;uniform sampler2D uBg;
uniform float uMat;uniform float uFrost;uniform float uShape;uniform float uVar;uniform vec3 uSeed;uniform mat3 uRot;
const float PZ=-2.6;

float hash(vec3 p){p=fract(p*0.3183099+0.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x);vec3 f=fract(x);f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm4(vec3 p){float a=0.5,s=0.0;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=0.5;}return s;}
float fbm6(vec3 p){float a=0.5,s=0.0;for(int i=0;i<6;i++){s+=a*noise(p);p=p*2.01+vec3(4.1,2.3,7.7);a*=0.5;}return s;}

float map(vec3 p){
  vec3 q=uRot*p;
  if(uShape<0.5)return length(q)-1.15;
  if(uShape<1.5){vec3 b=abs(q)-vec3(0.76);return length(max(b,0.0))+min(max(b.x,max(b.y,b.z)),0.0)-0.26;}
  if(uShape<2.5){vec2 t=vec2(length(q.xz)-0.86,q.y);return length(t)-0.4;}
  float d=length(q)-1.08;
  d+=0.12*sin(3.1*q.x+uTime*0.9)*sin(2.7*q.y+uTime*0.7)*sin(3.3*q.z+uTime*0.8);
  return d*0.72;
}
vec3 calcN(vec3 p){const vec2 k=vec2(1.0,-1.0);const float h=0.0012;
  return normalize(k.xyy*map(p+k.xyy*h)+k.yyx*map(p+k.yyx*h)+k.yxy*map(p+k.yxy*h)+k.xxx*map(p+k.xxx*h));}
bool sphereHit(vec3 ro,vec3 rd,float r,out float t0,out float t1){float b=dot(ro,rd);float c=dot(ro,ro)-r*r;float h=b*b-c;
  if(h<0.0)return false;h=sqrt(h);t0=-b-h;t1=-b+h;return t1>0.0;}
float march(vec3 ro,vec3 rd){float t0,t1;if(!sphereHit(ro,rd,1.75,t0,t1))return -1.0;float t=max(t0,0.0);
  for(int i=0;i<96;i++){float d=map(ro+rd*t);if(d<0.0006)return t;t+=d;if(t>t1)break;}return -1.0;}

vec3 studio(vec3 rd){
  vec3 c=mix(vec3(0.015,0.016,0.02),vec3(0.13,0.135,0.15),smoothstep(-0.4,0.9,rd.y));
  if(rd.y>0.05){vec2 q=rd.xz/rd.y;vec2 b=abs(q-vec2(-0.5,0.4))-vec2(0.55,0.32);
    c+=vec3(2.6,2.5,2.35)*smoothstep(0.06,0.0,max(b.x,b.y));}
  if(rd.x>0.05){vec2 q=rd.yz/rd.x;vec2 b=abs(q-vec2(0.1,0.3))-vec2(0.9,0.08);
    c+=vec3(1.2,1.35,1.6)*smoothstep(0.05,0.0,max(b.x,b.y));}
  vec3 Ld=normalize(uLight);float l=max(dot(rd,Ld),0.0);
  c+=vec3(7.0,6.6,6.0)*pow(l,420.0)+vec3(0.35,0.32,0.3)*pow(l,10.0);
  return c;
}
// shaded backdrop plane (with object shadow / caustic); falls back to studio env
vec3 backdrop(vec3 ro,vec3 rd,float lod){
  if(rd.z>-0.001)return studio(rd);
  float t=(PZ-ro.z)/rd.z;vec3 p=ro+rd*t;
  vec2 uv=p.xy*0.16+vec2(0.5,0.5);
  vec3 c=texture2D(uBg,uv,lod).rgb;c=c*c;
  vec3 L=uLight-p;float dl=length(L);L/=dl;
  float lit=(0.25+1.25*max(L.z,0.0))*(6.0/(4.0+0.18*dl*dl));
  vec3 ab=uLight-p;float tt=clamp(dot(-p,ab)/dot(ab,ab),0.0,1.0);float dd=length(p+ab*tt);
  float sh=smoothstep(0.45,1.35,dd);
  if(uMat<0.5){float ca=exp(-dd*dd*7.0)*1.8*(1.0-uFrost*0.6);c*=lit*(mix(0.55,1.0,sh)+ca*vec3(1.0,0.95,0.85));}
  else{c*=lit*mix(0.18,1.0,sh)*0.13;}
  float vg=exp(-dot(p.xy,p.xy)*0.02);
  return c*vg;
}
vec3 envFull(vec3 ro,vec3 rd,float lod){return rd.z<-0.001?backdrop(ro,rd,lod):studio(rd);}

vec3 shadeGlass(vec3 p,vec3 rd,vec3 n){
  if(uFrost>0.001){vec3 q=p*38.0;n=normalize(n+uFrost*0.16*(vec3(noise(q),noise(q+7.1),noise(q+13.7))-0.5));}
  float cosi=clamp(dot(-rd,n),0.0,1.0);
  float fr=0.04+0.96*pow(1.0-cosi,5.0);
  float lod=uFrost*5.5;
  vec3 refl=envFull(p,reflect(rd,n),lod*0.6);
  vec3 r1=refract(rd,n,1.0/1.5);
  float t=0.02;vec3 q;
  for(int i=0;i<48;i++){q=p+r1*t;float d=-map(q);if(d<0.0008)break;t+=max(d,0.004);}
  q=p+r1*t;
  vec3 n2=-calcN(q);
  vec3 col;
  vec3 oR=refract(r1,n2,1.5-0.035);if(dot(oR,oR)<0.01)oR=reflect(r1,n2);
  vec3 oG=refract(r1,n2,1.5);if(dot(oG,oG)<0.01)oG=reflect(r1,n2);
  vec3 oB=refract(r1,n2,1.5+0.045);if(dot(oB,oB)<0.01)oB=reflect(r1,n2);
  col.r=envFull(q,oR,lod).r;col.g=envFull(q,oG,lod).g;col.b=envFull(q,oB,lod).b;
  col*=exp(-t*vec3(0.16,0.06,0.04));
  col=mix(col,col*0.8+vec3(0.05,0.055,0.06),uFrost*0.6);
  vec3 Ld=normalize(uLight-p);vec3 Hh=normalize(Ld-rd);
  float spec=pow(max(dot(n,Hh),0.0),mix(1200.0,70.0,uFrost))*mix(8.0,1.4,uFrost);
  float rim=pow(1.0-cosi,3.0)*0.25;
  return mix(col,refl,fr)+spec*vec3(1.0,0.97,0.92)+rim*vec3(0.75,0.85,1.0);
}

vec3 marbleAlbedo(vec3 q){
  q=q*1.15+uSeed;
  vec3 w=vec3(fbm4(q),fbm4(q+vec3(5.2,1.3,2.8)),fbm4(q+vec3(9.1,4.7,7.3)));
  vec2 w2=vec2(fbm4(q+3.0*w+vec3(1.7,9.2,0.0)),fbm4(q+3.0*w+vec3(8.3,2.8,4.4)));
  float v=0.75*fbm4(q*0.7+2.0*vec3(w2,w.z))+0.25*fbm6(q*1.6+w*1.5);
  float s=sin((q.x*1.1+q.y*0.6+q.z*0.3)*1.7+v*7.5);
  float vein=1.0-smoothstep(0.0,0.07+0.22*w.x*w.x,abs(s));
  float halo=1.0-smoothstep(0.0,0.55,abs(s));
  float s2=sin((q.y*0.9-q.z*0.7+q.x*0.3)*3.2+w2.x*9.0);
  float vein2=(1.0-smoothstep(0.0,0.035,abs(s2)))*smoothstep(0.45,0.6,w.y);
  vec3 base,cloud,vc,v2c;
  if(uVar<0.5){base=vec3(0.88,0.875,0.86);cloud=vec3(0.72,0.73,0.75);vc=vec3(0.34,0.36,0.4);v2c=vec3(0.58,0.56,0.52);}
  else if(uVar<1.5){base=vec3(0.03,0.03,0.035);cloud=vec3(0.085,0.085,0.095);vc=vec3(0.93,0.92,0.89);v2c=vec3(0.78,0.64,0.42);}
  else if(uVar<2.5){base=vec3(0.02,0.24,0.14);cloud=vec3(0.07,0.44,0.29);vc=vec3(0.8,0.93,0.84);v2c=vec3(0.01,0.07,0.05);}
  else{base=vec3(0.9,0.68,0.64);cloud=vec3(0.97,0.83,0.79);vc=vec3(0.55,0.3,0.32);v2c=vec3(0.99,0.93,0.9);}
  vec3 a=mix(base,cloud,smoothstep(0.3,0.75,v));
  a=mix(a,mix(a,vc,0.4),halo*halo*0.55);
  a=mix(a,vc,vein*0.9);a=mix(a,v2c,vein2*0.6);
  return a*a;
}
vec3 sssColor(){
  if(uVar<0.5)return vec3(1.0,0.84,0.68);
  if(uVar<1.5)return vec3(0.08,0.075,0.07);
  if(uVar<2.5)return vec3(0.15,0.95,0.55);
  return vec3(1.0,0.55,0.45);
}
vec3 shadeMarble(vec3 p,vec3 rd,vec3 n){
  vec3 alb=marbleAlbedo(uRot*p);
  vec3 L=normalize(uLight-p);vec3 V=-rd;vec3 Hh=normalize(L+V);
  float ndl=dot(n,L);
  float wrap=max((ndl+0.5)/1.5,0.0);
  float th=0.0;for(int i=1;i<=4;i++){float h=0.14*float(i);th+=clamp(-map(p-n*h)/h,0.0,1.0);}th*=0.25;
  float trans=exp(-3.2*th);
  float back=pow(clamp(dot(V,-L)*0.5+0.5,0.0,1.0),2.0);
  float ao=1.0;for(int i=1;i<=4;i++){float h=0.05*float(i);ao-=(h-map(p+n*h))*0.9/float(i);}ao=clamp(ao,0.25,1.0);
  vec3 lc=vec3(1.0,0.97,0.92)*1.75;
  vec3 col=alb*(wrap*lc*0.85+vec3(0.08,0.085,0.1)*ao);
  col+=alb*sssColor()*(trans*(0.3+1.4*back))*0.55;
  float rough=0.16,a2=rough*rough*rough*rough;float nh=max(dot(n,Hh),0.0);
  float Dg=a2/(3.14159*pow(nh*nh*(a2-1.0)+1.0,2.0));
  float F=0.04+0.96*pow(1.0-max(dot(Hh,V),0.0),5.0);
  col+=lc*Dg*F*0.25*max(ndl,0.0);
  vec3 R=reflect(rd,n);float frv=0.04+0.96*pow(1.0-max(dot(n,V),0.0),5.0);
  col+=envFull(p,R,1.0)*frv*0.85*ao;
  return col;
}
void main(){
  vec2 uv=(gl_FragCoord.xy*2.0-uRes)/min(uRes.x,uRes.y)*(uRes.x<uRes.y?1.25:1.0);
  vec3 ro=vec3(0.0,0.0,4.4);vec3 rd=normalize(vec3(uv,-2.0));
  float t=march(ro,rd);vec3 col;
  if(t>0.0){vec3 p=ro+rd*t;vec3 n=calcN(p);col=uMat<0.5?shadeGlass(p,rd,n):shadeMarble(p,rd,n);}
  else col=backdrop(ro,rd,0.0);
  col*=1.05;
  col=(col*(2.51*col+0.03))/(col*(2.43*col+0.59)+0.14);
  col=pow(clamp(col,0.0,1.0),vec3(1.0/2.2));
  vec2 q=gl_FragCoord.xy/uRes;col*=0.55+0.45*pow(16.0*q.x*q.y*(1.0-q.x)*(1.0-q.y),0.2);
  col+=(hash(vec3(gl_FragCoord.xy,uTime))-0.5)/255.0;
  gl_FragColor=vec4(col,1.0);
}`;
})();
