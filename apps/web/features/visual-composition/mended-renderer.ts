import { FACE_FLOATS, SEAM_FLOATS, type MendedGeometry, type MendedPart } from './mended-geometry';

/**
 * Draws the mended surface (`mended-geometry.ts`) with WebGL 2: polished stone, a hollow where a
 * piece is missing, the lifted piece and its shadow, and gold with real relief under one light.
 * The project's own code with no dependency. It knows nothing about the page: it is given a camera,
 * each piece's offset and each composition's clock, and draws one frame when asked.
 */

/** Pieces that can move at once on one page, and compositions with a clock of their own. */
export const MOVING_LIMIT = 48;
export const CLOCK_LIMIT = 40;

export interface MendedLook {
  /** The surface, four stones, and the hollow: 18 numbers from 0 to 1. */
  stone: Float32Array;
  /** The metal from its darkest to its brightest: 12 numbers. */
  metal: Float32Array;
  /** Relief, sheen, falloff and shadow of the stone; relief, crack darkness, lit edge and contact shadow of the gold. */
  stoneFinish: [number, number, number, number];
  metalFinish: [number, number, number, number];
}

export interface MendedFrame {
  /** The point of the page in the middle of the canvas, and canvas pixels per page pixel. */
  centre: [number, number];
  scale: number;
  /** The middle of the window on the page, and its height: what the light is measured in. */
  window: [number, number, number];
  light: [number, number];
  seconds: number;
  /** How strongly light runs along the gold; 0 when motion is reduced. */
  shimmer: number;
  clocks: Float32Array;
}

/** Where a piece is on its way: offset, turn in radians, and how far it is lifted (0 when home). */
export type MendedPose = { x: number; y: number; turn: number; lift: number };

// Shaders. World units are page pixels; `uW` and `uV` put the light in the window, whatever the canvas's height.
const NOISE = `
float h21(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*37.7);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}`;
const HEAD = `#version 300 es
precision highp float;precision highp int;
uniform vec2 uC,uR;uniform float uZ;uniform vec4 uP[48];uniform vec2 uO[48];
vec2 mv(vec2 p,float i){if(i<-.5)return p;int k=int(i+.5);vec4 t=uP[k];float c=cos(t.z),s=sin(t.z);vec2 d=p-uO[k];return uO[k]+vec2(c*d.x-s*d.y,s*d.x+c*d.y)+t.xy;}
vec2 rt(vec2 n,float i){if(i<-.5)return n;float a=uP[int(i+.5)].z,c=cos(a),s=sin(a);return vec2(c*n.x-s*n.y,s*n.x+c*n.y);}
vec4 clip(vec2 w){vec2 q=(w-uC)*uZ/uR*2.;return vec4(q.x,-q.y,0,1);}`;
const FRAG = `#version 300 es
precision highp float;precision highp int;uniform vec2 uC,uR,uL,uW;uniform float uZ,uTime,uGl,uV;out vec4 o;` + NOISE;
const SHADERS = {
  face: [HEAD + `layout(location=0)in vec2 p;layout(location=1)in vec2 l;layout(location=2)in vec4 m;layout(location=3)in float pc;out vec2 vL,vW;out vec4 vM;out float vLift;
void main(){vec2 w=mv(p,pc);vLift=pc<-.5?0.:uP[int(pc+.5)].w;vL=l;vW=p;vM=m;gl_Position=clip(w);}`,
  FRAG + `in vec2 vL,vW;in vec4 vM;in float vLift;uniform vec3 uPal[6];uniform vec4 uMt;uniform sampler2D uM;uniform float uAny;
// What is missing (r) and what hangs over the page (g), as wide as r page pixels around a point.
vec2 around(vec2 off,float r){vec2 at=(gl_FragCoord.xy+off*vec2(1,-1)*uZ)/uR,k=r*uZ/uR;float lod=max(0.,log2(r*uZ*.25*.6));vec2 s=vec2(0);for(int i=0;i<12;i++){float a=float(i)*2.39996,d=sqrt((float(i)+.5)/12.);s+=textureLod(uM,at+vec2(cos(a),sin(a))*d*k,lod).rg;}return s/12.;}
void main(){
  vec2 s=(uC+(gl_FragCoord.xy-.5*uR)*vec2(1,-1)/uZ-uW)/uV;vec2 t=vM.xy;float m=vM.w,r=vM.z;float key=1.-smoothstep(.0,1.25,length((s-uL)*vec2(.72,1.)));float slope=dot(t,normalize(vec2(-.55,-.8)));
  float tex=uMt.x,f=fbm(vW*.0042+r*9.),f2=fbm(vW*vec2(.03,.011)+f*3.),grain=h21(floor(vW*1.7))-.5;vec3 c;float sheen=0.;
  if(m>8.5){c=uPal[5]*(.8+.45*f);float deep=1.-around(vec2(-7.,-15.),26.).r,rim=1.-around(vec2(0),9.).r;c*=1.-uMt.w*clamp(deep*.95+rim*.35,0.,1.);}
  else if(m<.5){c=uPal[0]*(1.+.42*tex*slope*(.55+.45*r));c*=1.+.24*tex*(f-.5);sheen=.055;}
  else{int k=int(m+.5);c=uPal[k];float band=smoothstep(.16,.0,abs(vL.x*.75+vL.y*.65+.35-(uL.x-s.x)*.35+f*.12));c*=1.+tex*((f2-.45)*.16+.24*dot(vL,normalize(vec2(-.5,-.8))));c+=band*.035*uMt.y*(m>1.5&&m<2.5?1.:.5);sheen=m>1.5&&m<2.5?.11:.07;}
  c*=mix(1.,.86+.56*key,uMt.z);c+=sheen*uMt.y*key*key*(.75+.5*slope)*vec3(1.,.975,.93);c+=grain*.012*tex;c*=1.+vLift*.14*uMt.z;
  float vig=smoothstep(1.35,.35,length(s*vec2(.62,.95)));c*=mix(1.,.7+.3*vig,uMt.z);
  // The shadow of whatever hangs over this, soft and wide, with a closer one where it nearly touches.
  if(uAny>.5&&vLift<.002&&textureLod(uM,gl_FragCoord.xy/uR,6.).g>.0){float wide=around(vec2(-6.,-16.),46.).g,near=around(vec2(-2.,-5.),13.).g;c*=1.-uMt.w*clamp(wide*.62+near*.34,0.,.9);}
  o=vec4(c,1);}`],
  mask: [HEAD + `layout(location=0)in vec2 p;layout(location=3)in float pc;uniform float uOver;out float vA;
void main(){vA=uOver>.5?smoothstep(0.,.35,uP[int(pc+.5)].w):1.;gl_Position=clip(uOver>.5?mv(p,pc):p);}`,
  FRAG + `in float vA;uniform float uOver;void main(){o=uOver>.5?vec4(0,vA,0,1):vec4(1,0,0,1);}`],
  seam: [HEAD + `layout(location=0)in vec4 p;layout(location=1)in vec4 q;layout(location=2)in vec4 r;uniform float uT[${CLOCK_LIMIT}];out float vD,vG,vK,vH,vS,vO,vA;
void main(){float now=99.;if(r.w>-.5)now=uT[int(r.w+.5)];float t=now-q.w;float on=smoothstep(0.,.055,t);float g=max(q.y,.62/uZ*step(.01,q.y))*on;vH=on*(1.-smoothstep(.02,.16,t));vG=g;vA=clamp(q.y*uZ/.55,.28,1.);vO=q.y*.3*(1.-on);vK=q.z;vO*=step(.001,vK);vS=r.y;float ext=max(max(g,vO*1.5),1.6)+1.6/uZ+.8;vD=q.x*ext;gl_Position=clip(mv(p.xy,r.z)+rt(p.zw,r.z)*q.x*ext);}`,
  FRAG + `in float vD,vG,vK,vH,vS,vO,vA;
void main(){float d=abs(vD),px=1./uZ;float cov=vG>.02?clamp((vG-d)/px+.5,0.,1.)*vA:0.;float u=min(d/max(vG,.01),1.);float h=vG*.62*pow(max(0.,1.-u*u*u),.5)*step(.02,vG);
  float cw=max(.78,.55*px);float cr=vK*max(exp(-(d*d)/(cw*cw)),vO>.05?clamp((vO-d)/px+.5,0.,1.):0.)*min(1.,.45+uZ*.55);
  float run=fract((vS*100.-uTime*210.)/980.)*980.-700.;float gl=run>0.?exp(-run*run/300.):exp(run/70.);gl*=.45+.55*vn(vec2(vS*.35,uTime*.16));
  o=vec4(h*h*h,cr,max(vH,gl*uGl)*cov,cov);}`],
  zero: [HEAD + `layout(location=0)in vec2 p;layout(location=3)in float pc;void main(){gl_Position=clip(mv(p,pc));}`, FRAG + `void main(){o=vec4(0);}`],
  metal: [`#version 300 es
void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}`,
  FRAG + `uniform sampler2D uS;uniform vec3 uG[4];uniform vec4 uGm;
float H(vec2 u){return pow(max(texture(uS,u).r,0.),.3333);}
void main(){
  vec2 uv=gl_FragCoord.xy/uR,e=1./uR;vec4 s=texture(uS,uv);vec2 w=uC+(gl_FragCoord.xy-.5*uR)*vec2(1,-1)/uZ;vec2 q=(w-uW)/uV;
  float gx=texture(uS,uv+vec2(e.x,0)).g-texture(uS,uv-vec2(e.x,0)).g,gy=texture(uS,uv-vec2(0,e.y)).g-texture(uS,uv+vec2(0,e.y)).g;float near=textureLod(uS,uv,3.).a,wide=textureLod(uS,uv,5.).a;
  float lip=clamp(dot(vec2(gx,gy),normalize(vec2(-.5,-.85))),-1.,1.);float key=1.-smoothstep(0.,1.3,length(q-uL));vec3 col=vec3(0);float al=clamp(s.g,0.,1.)*uGm.y;
  vec3 add=vec3(1.,.97,.92)*max(lip,0.)*(.07+.13*key)*uGm.z;al=max(al,clamp(near*1.5,0.,.42)*(1.-s.a)*uGm.w);add+=uG[1]*wide*.09*(.4+key)*uGm.x;add+=uG[2]*uGm.x*(textureLod(uS,uv,2.5).b*.18+textureLod(uS,uv,4.5).b*.36);
  float cov=clamp(s.a,0.,1.);
  if(cov>.003){
    float hx=(H(uv+vec2(e.x,0))-H(uv-vec2(e.x,0)))*.5*uZ,hy=(H(uv-vec2(0,e.y))-H(uv+vec2(0,e.y)))*.5*uZ;float n1=fbm(w*.09),n2=vn(w*.55);vec3 n=normalize(vec3(-vec2(hx,hy)*1.15*uGm.x+((vec2(n1,fbm(w*.09+7.))-.47)*.55+(n2-.5)*.12)*uGm.x,1.));
    vec3 L=normalize(vec3(uL-q,.62));vec3 r=reflect(vec3(0,0,-1),n);float v=.47-.5*r.y-.24*r.x+.22*(n1-.45)+.16*(key-.35);
    vec3 g=mix(uG[0],uG[1],smoothstep(.02,.42,v));g=mix(g,uG[2],smoothstep(.4,.66,v));g=mix(g,uG[3],smoothstep(.72,1.02,v));g=mix(uG[2],g,uGm.x);
    float sp=pow(max(dot(r,L),0.),26.);g+=uG[3]*sp*.5*uGm.x;float sw=(q.x*.8+q.y*.5+1.3)/2.6-(fract(uTime/9.)*1.9-.45);g*=1.+.5*uGl*uGm.x*exp(-sw*sw/.006);
    float heat=clamp(s.b,0.,1.);g=mix(g*(1.-.13*uGl*uGm.x),uG[3],heat*.85)+uG[2]*.5*heat*heat;col=mix(col,g,cov);al=max(al,cov);add*=1.-cov;o=vec4(col+add,al);return;}
  o=vec4(add,al);}`]
} satisfies Record<string, readonly [string, string]> as Record<'face' | 'mask' | 'seam' | 'zero' | 'metal', readonly [string, string]>;

type Uniforms = Record<string, WebGLUniformLocation | null>;
type Program = { program: WebGLProgram; uniforms: Uniforms };
type ShaderName = keyof typeof SHADERS;

export interface MendedRenderer {
  load(geometry: MendedGeometry): void;
  resize(width: number, height: number): void;
  draw(frame: MendedFrame, look: MendedLook, poses: ReadonlyMap<number, MendedPose>): void;
  dispose(): void;
}

/** Null where the browser cannot draw it; the page then keeps its CSS stone. */
export function createMendedRenderer(canvas: HTMLCanvasElement): MendedRenderer | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
  if (!gl) return null;
  const relief = gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('EXT_float_blend');

  const compile = ([vertex, fragment]: readonly [string, string]): Program | null => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const uniforms: Uniforms = {};
    for (let index = 0; index < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); index += 1) {
      const name = gl.getActiveUniform(program, index)!.name.replace('[0]', '');
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  };
  const programs = {} as Record<ShaderName, Program>;
  for (const name of Object.keys(SHADERS) as ShaderName[]) {
    const program = compile(SHADERS[name]);
    if (!program) return null;
    programs[name] = program;
  }

  /** A vertex buffer whose attributes have these sizes, in order. */
  const buffer = (sizes: number[]) => {
    const array = gl.createVertexArray();
    const data = gl.createBuffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, data);
    const stride = sizes.reduce((sum, size) => sum + size, 0) * 4;
    let offset = 0;
    sizes.forEach((size, index) => { gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset); offset += size * 4; });
    return { array, data };
  };
  const faces = buffer([2, 2, 4, 1]);
  const seams = buffer([4, 4, 4]);
  const nothing = gl.createVertexArray();
  const texture = gl.createTexture();
  const target = gl.createFramebuffer();
  /** What is missing and what hangs over the page, small, so that it can be read as widely as a shadow falls. */
  const veil = gl.createTexture();
  const veiled = gl.createFramebuffer();
  const small = (size: number) => Math.max(1, Math.ceil(size / 4));

  let geometry: MendedGeometry | null = null;
  /** The arriving pieces, by their number on the page, in the order the shaders know them. */
  let slots = new Map<number, number>();
  const pivots = new Float32Array(MOVING_LIMIT * 2);
  const poseData = new Float32Array(MOVING_LIMIT * 4);
  let [width, height] = [0, 0];

  return {
    load(next) {
      geometry = next;
      slots = new Map(next.parts.flatMap((part, index) => (part.arrives ? [index] : [])).slice(0, MOVING_LIMIT).map((index, slot) => [index, slot]));
      for (const [index, slot] of slots) pivots.set(next.parts[index]!.pivot, slot * 2);
      const numbered = (source: Float32Array, stride: number, at: number) => {
        const copy = source.slice();
        for (let index = at; index < copy.length; index += stride) if (copy[index]! >= 0) copy[index] = slots.get(copy[index]!) ?? -1;
        return copy;
      };
      const send = ({ data }: { data: WebGLBuffer }, values: Float32Array) => { gl.bindBuffer(gl.ARRAY_BUFFER, data); gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW); };
      send(faces, numbered(next.faces, FACE_FLOATS, 8));
      send(seams, numbered(next.seams, SEAM_FLOATS, 10));
    },

    resize(nextWidth, nextHeight) {
      if (nextWidth === width && nextHeight === height) return;
      [width, height] = [nextWidth, nextHeight];
      canvas.width = width;
      canvas.height = height;
      const settings = () => {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      };
      gl.bindTexture(gl.TEXTURE_2D, veil);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, small(width), small(height), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      settings();
      gl.bindFramebuffer(gl.FRAMEBUFFER, veiled);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, veil, 0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (relief) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      settings();
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    },

    draw(frame, look, poses) {
      if (!geometry || !width || !height) return;
      const { parts, ground, network } = geometry;
      poseData.fill(0);
      for (const [index, slot] of slots) { const pose = poses.get(index); if (pose) poseData.set([pose.x, pose.y, pose.turn, pose.lift], slot * 4); }
      const [halfWidth, halfHeight] = [width / frame.scale / 2 + 260, height / frame.scale / 2 + 260];
      const [cx, cy] = frame.centre;
      const seen = (part: MendedPart, pose: MendedPose | undefined) => part.box[2] + (pose?.x ?? 0) > cx - halfWidth && part.box[0] + (pose?.x ?? 0) < cx + halfWidth && part.box[3] + Math.max(0, pose?.y ?? 0) > cy - halfHeight && part.box[1] + Math.min(0, pose?.y ?? 0) < cy + halfHeight;
      const live = [...slots.keys()].map((index) => ({ part: parts[index]!, pose: poses.get(index) })).filter(({ part, pose }) => seen(part, pose)).sort((a, b) => (a.pose?.lift ?? 0) - (b.pose?.lift ?? 0));
      const moved = (pose: MendedPose | undefined) => pose !== undefined && (pose.lift > 0.002 || Math.abs(pose.x) + Math.abs(pose.y) > 0.1);

      const select = (name: ShaderName) => {
        const { program, uniforms: u } = programs[name];
        gl.useProgram(program);
        gl.uniform2f(u.uC ?? null, cx, cy);
        gl.uniform2f(u.uR ?? null, width, height);
        gl.uniform1f(u.uZ ?? null, frame.scale);
        gl.uniform2f(u.uW ?? null, frame.window[0], frame.window[1]);
        gl.uniform1f(u.uV ?? null, frame.window[2]);
        gl.uniform2f(u.uL ?? null, ...frame.light);
        gl.uniform1f(u.uTime ?? null, frame.seconds);
        gl.uniform1f(u.uGl ?? null, frame.shimmer);
        gl.uniform3fv(u.uPal ?? null, look.stone);
        gl.uniform4fv(u.uMt ?? null, look.stoneFinish);
        gl.uniform3fv(u.uG ?? null, look.metal);
        gl.uniform4fv(u.uGm ?? null, look.metalFinish);
        gl.uniform4fv(u.uP ?? null, poseData);
        gl.uniform2fv(u.uO ?? null, pivots);
        gl.uniform1fv(u.uT ?? null, frame.clocks);
        return u;
      };
      const run = (array: WebGLVertexArrayObject, [first, count]: readonly [number, number]) => { if (!count) return; gl.bindVertexArray(array); gl.drawArrays(gl.TRIANGLES, first, count); };

      // First the metal's height, the cracks and the glow, into a texture.
      gl.viewport(0, 0, width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      select('seam');
      run(seams.array, network);
      for (const { part, pose } of live) {
        if (moved(pose)) { gl.disable(gl.BLEND); select('zero'); run(faces.array, part.faces); gl.enable(gl.BLEND); }
        select('seam');
        run(seams.array, part.seams);
      }
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.generateMipmap(gl.TEXTURE_2D);

      // What is missing, and what is on its way over it.
      const away = live.filter(({ pose }) => moved(pose));
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, veil);
      if (away.length) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, veiled);
        gl.viewport(0, 0, small(width), small(height));
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendEquation(gl.MAX);
        const mask = select('mask');
        for (const over of [0, 1]) {
          gl.uniform1f(mask.uOver ?? null, over);
          for (const { part } of away) run(faces.array, part.faces);
        }
        gl.blendEquation(gl.FUNC_ADD);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.viewport(0, 0, width, height);
      }
      gl.activeTexture(gl.TEXTURE0);

      // Then the stone, each arriving piece over it, and the metal lit from its height.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.clearColor(look.stone[0]!, look.stone[1]!, look.stone[2]!, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      let u = select('face');
      gl.uniform1i(u.uM ?? null, 1);
      gl.uniform1f(u.uAny ?? null, away.length ? 1 : 0);
      run(faces.array, ground);
      // The ones that are home first, so what is still coming passes over them.
      for (const { part } of live) run(faces.array, part.faces);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      u = select('metal');
      gl.uniform1i(u.uS ?? null, 0);
      run(nothing, [0, 3]);
    },

    dispose() {
      for (const { array, data } of [faces, seams]) { gl.deleteBuffer(data); gl.deleteVertexArray(array); }
      gl.deleteVertexArray(nothing);
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(target);
      gl.deleteTexture(veil);
      gl.deleteFramebuffer(veiled);
      for (const { program } of Object.values(programs)) gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
