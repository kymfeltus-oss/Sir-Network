/* WebGL2 compositor for the owner camera's virtual background. One frame is:
     1. refine:  the small person mask is upsampled along the camera picture's own edges (joint bilateral), so hair
                 and fingers follow the real outline instead of the mask's coarse grid;
     2. blur:    Studio Blur only. The room, without the streamer, is blurred with a disc like a wide-open lens;
     3. compose: the background is drawn as a full-frame bottom pass, then the streamer is alpha-blended as a separate
                 foreground pass. The mask is enlarged to the full picture before it is cut, so the edge is about as
                 wide as a pixel or two at any mask size.
   Both outputs, the streamer's preview and the viewers' picture, are drawn side by side in one frame of one canvas and
   copied out from there. Drawing one after the other on the same canvas is not safe: iPhones run the copy late and mix
   blocks of the second picture into the first.
   Textures keep their first row at the top of the picture; only drawing to the canvas flips. */

/** How far edge colours are taken from inside the streamer, so none of the real room's colour outlines them. For a
    1080-line picture; scales with the real one. */
const EDGE_COLOR_PX = 1;
/** Evens out single stray pixels along the outline before it is cut. Same scale. */
const EDGE_SMOOTH_PX = 1;
/** Taken off all round the outline, where bright things right behind the streamer stick to it. Same scale. */
const EDGE_TRIM_PX = 1;
const REFERENCE_LINES = 1080;
/** Width of the rounded corner where a seated body leaves the camera picture, as a share of it. */
const CORNER = 0.1;

const VERTEX = `#version 300 es
uniform float uFlip;
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = vec2(p.x, mix(p.y, 1.0 - p.y, uFlip));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const REFINE = `#version 300 es
precision highp float;
uniform sampler2D uCamera;
uniform sampler2D uMask;
uniform vec2 uStep;
/** Where the camera frame lies inside the square mask: left, top, width, height. */
uniform vec4 uMaskBox;
uniform vec2 uMaskInset;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 here = texture(uCamera, vUv).rgb;
  float sum = 0.0;
  float total = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 uv = vUv + o * uStep;
      vec3 d = texture(uCamera, uv).rgb - here;
      float w = exp(-dot(o, o) / 4.5) * (exp(-dot(d, d) / 0.04) + 0.02);
      // Kept off the box edges, where the empty border around it would thin out shoulders that leave the frame.
      vec2 at = uMaskBox.xy + clamp(uv, uMaskInset, 1.0 - uMaskInset) * uMaskBox.zw;
      sum += texture(uMask, at).r * step(0.0, at.y) * w;
      total += w;
    }
  }
  outColor = vec4(sum / total, 0.0, 0.0, 1.0);
}`;

const ROOM = `#version 300 es
precision highp float;
uniform sampler2D uCamera;
uniform sampler2D uAlpha;
in vec2 vUv;
out vec4 outColor;
void main() {
  float room = 1.0 - smoothstep(0.2, 0.5, texture(uAlpha, vUv).r);
  outColor = vec4(texture(uCamera, vUv).rgb * room, room);
}`;

const DISC = `#version 300 es
precision highp float;
uniform sampler2D uRoom;
uniform vec2 uRadius;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 48; i++) {
    float r = sqrt((float(i) + 0.5) / 48.0);
    float t = float(i) * 2.399963;
    vec4 s = texture(uRoom, vUv + vec2(cos(t), sin(t)) * r * uRadius);
    // Bright spots win, as highlights do through a real lens.
    float w = 1.0 + 3.0 * pow(max(s.r, max(s.g, s.b)), 4.0);
    sum += s * w;
    total += w;
  }
  outColor = sum / total;
}`;

const BACKGROUND = `#version 300 es
precision highp float;
uniform sampler2D uCamera;
uniform sampler2D uBackground;
uniform bool uBlurMode;
/** Studio Blur only: the room is mirrored with the streamer, or the unmirrored one would show behind them. */
uniform bool uMirror;
uniform vec2 uCenter;
uniform vec2 uSize;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 background;
  if (uBlurMode) {
    // This pass is the complete frame-sized bottom layer. It never follows the streamer.
    vec2 at = uMirror ? vec2(1.0 - vUv.x, vUv.y) : vUv;
    vec4 room = texture(uBackground, at);
    background = room.a > 0.01 ? room.rgb / room.a : texture(uCamera, at).rgb;
  } else {
    vec2 uv = uCenter + (vUv - 0.5) * uSize;
    // The bias keeps a picture that is slightly larger than the frame crisp instead of dropping to its half-size copy.
    background = texture(uBackground, uv, -0.6).rgb;
  }
  outColor = vec4(background, 1.0);
}`;

const STREAMER = `#version 300 es
precision highp float;
uniform sampler2D uCamera;
uniform sampler2D uAlpha;
uniform bool uMirror;
uniform vec2 uPixel;
uniform float uEdge;
uniform vec2 uSmooth;
uniform vec2 uTrim;
/** Size of the streamer in the frame, 1 for the camera's own. They sit on the middle of its bottom edge. */
uniform float uScale;
/** How far the streamer is moved down, as a share of the frame. What passes its bottom edge is not shown. */
uniform float uDrop;
/** Where a body leaves the camera picture at the left and right: its top there, and how much to round that corner. */
uniform vec4 uSides;
uniform vec2 uCorner;
in vec2 vUv;
out vec4 outColor;
/** Seated in a studio, the streamer never reaches above this share of the frame, where its logos hang. */
const float HEADER_CEILING = 0.19;
/** The height above which a body that leaves the picture sideways is rounded off, like the outside of a shoulder. */
float cornerTop(float fromSide, vec2 side) {
  float t = clamp(1.0 - fromSide / uCorner.x, 0.0, 1.0);
  return mix(side.x - 0.1, side.x + uCorner.y, side.y * (1.0 - sqrt(1.0 - t * t)));
}
void main() {
  vec2 person = uMirror ? vec2(1.0 - vUv.x, vUv.y) : vUv;
  person = vec2(0.5, 1.0) + (person - vec2(0.5, 1.0 + uDrop)) / uScale;

  float here = texture(uAlpha, person).r;
  float left = texture(uAlpha, person - vec2(uSmooth.x, 0.0)).r;
  float right = texture(uAlpha, person + vec2(uSmooth.x, 0.0)).r;
  float up = texture(uAlpha, person - vec2(0.0, uSmooth.y)).r;
  float down = texture(uAlpha, person + vec2(0.0, uSmooth.y)).r;
  float corners = texture(uAlpha, person + uSmooth * 0.7).r + texture(uAlpha, person - uSmooth * 0.7).r
    + texture(uAlpha, person + uSmooth * vec2(0.7, -0.7)).r + texture(uAlpha, person + uSmooth * vec2(-0.7, 0.7)).r;
  // The cut is narrow, so there is no see-through border, and sits in the middle of the range: higher would take dark
  // hair, hats and hands with it.
  float level = (here * 2.0 + left + right + up + down + corners) / 10.0;
  float inner = min(
    min(texture(uAlpha, person + vec2(uTrim.x, 0.0)).r, texture(uAlpha, person - vec2(uTrim.x, 0.0)).r),
    min(texture(uAlpha, person + vec2(0.0, uTrim.y)).r, texture(uAlpha, person - vec2(0.0, uTrim.y)).r)
  );
  // Threshold only after the refined mask has been upscaled. Semi-transparent room pixels below 0.42
  // become fully transparent instead of leaving a gray edge around the face and jaw.
  float maskValue = min(level, inner);
  float alpha = smoothstep(0.42, 0.62, maskValue);
  if (uScale < 1.0 || uDrop > 0.0) {
    // Smaller than the frame or moved down, the camera picture ends inside it.
    if (person != clamp(person, 0.0, 1.0)) alpha = 0.0;
    alpha *= smoothstep(HEADER_CEILING - 0.015, HEADER_CEILING + 0.015, vUv.y);
  }
  if (uScale < 1.0) {
    vec2 side = person.x < 0.5 ? uSides.xy : uSides.zw;
    float fromSide = min(person.x, 1.0 - person.x);
    if (side.y > 0.0 && fromSide < uCorner.x && person.y > side.x - 0.1) {
      float top = cornerTop(fromSide, side);
      alpha *= smoothstep(top - uPixel.y, top + uPixel.y, person.y);
    }
  }

  // Beside the edge, the colour comes from a little further inside the streamer. Which way that is takes a wider look
  // than the cut does, or single strands of hair would point it back at the room.
  vec2 wide = uSmooth * 3.0;
  vec2 inward = vec2(
    texture(uAlpha, person + vec2(wide.x, 0.0)).r - texture(uAlpha, person - vec2(wide.x, 0.0)).r,
    texture(uAlpha, person + vec2(0.0, wide.y)).r - texture(uAlpha, person - vec2(0.0, wide.y)).r
  );
  float slope = length(inward);
  float nearEdge = 1.0 - smoothstep(0.6, 0.9, here);
  vec2 shift = slope > 0.01 ? inward / slope * uPixel * uEdge * nearEdge : vec2(0.0);
  vec3 camera = texture(uCamera, person + shift).rgb;
  outColor = vec4(camera, alpha);
}`;

export type BackgroundPlacement = { offsetX: number; offsetY: number; zoom: number };

/** The part of the picture to show, in its own 0-1 coordinates. It always fills the frame without stretching: a shift
    that would uncover an edge brings just enough extra zoom to stay covered. */
export function placeBackground(
  frame: { width: number; height: number },
  image: { width: number; height: number },
  { offsetX, offsetY, zoom }: BackgroundPlacement,
) {
  const cover = Math.max(frame.width / image.width, frame.height / image.height);
  const full = { width: frame.width / (image.width * cover), height: frame.height / (image.height * cover) };
  // Largest visible share of one axis that keeps [centre - v/2, centre + v/2] inside the picture.
  const limit = (offset: number) => 0.5 / (0.5 + Math.abs(offset));
  const scale = Math.max(zoom, full.width / limit(offsetX), full.height / limit(offsetY));
  const width = full.width / scale;
  const height = full.height / scale;
  return { centerX: 0.5 - offsetX * width, centerY: 0.5 - offsetY * height, width, height };
}

type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number };
type Program = { program: WebGLProgram; uniform: (name: string) => WebGLUniformLocation | null };

/** Where the camera frame lies inside the square mask, 0-1 from the top left. The top is negative when the mask covers
    only the lower part of the frame; above it there is nobody. */
export type MaskBox = { left: number; top: number; width: number; height: number };

/** A body leaving the camera picture at one side: its top there, 0-1 from the top, and how much to round it, 0-1. */
export type Side = { top: number; strength: number };
/** How the streamer sits in the picture; `drop` moves them down by a share of it. The sides only count below full size. */
export type Pose = { scale: number; drop: number; left: Side; right: Side };

/** The streamer's size in front of a wide studio: shoulders in the chair, head below the logos. Fixed, so it never
    zooms. */
const SEATED_SCALE = 0.84;

/** Where the streamer sits. An upright frame is so narrow that shoulders reach both its sides: any smaller, they would
    end in a straight line beside the chair. There the picture keeps its full width and moves down instead, by as much as
    the smaller size takes off the top, so the head stays below the logos all the same. */
export function seat(frame: { width: number; height: number }, inStudio: boolean): { scale: number; drop: number } {
  if (!inStudio) return { scale: 1, drop: 0 };
  return frame.height > frame.width ? { scale: 1, drop: 1 - SEATED_SCALE } : { scale: SEATED_SCALE, drop: 0 };
}

/** A studio picture is always in normal orientation; only the streamer, and the real room in Studio Blur, may be
    mirrored for the host. */
export type Picture = { mirrorStreamer: boolean; placement: BackgroundPlacement | null };

export class VirtualBackgroundCompositor {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: { refine: Program; room: Program; disc: Program; background: Program; streamer: Program };
  private readonly camera: WebGLTexture;
  private readonly mask: WebGLTexture;
  private readonly image: WebGLTexture;
  private imageSize: { width: number; height: number } | null = null;
  private alpha: Target | null = null;
  private room: Target | null = null;
  private disc: Target | null = null;
  private frame = { width: 0, height: 0 };

  constructor() {
    this.canvas = document.createElement("canvas");
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser has no WebGL2.");
    this.gl = gl;
    this.programs = {
      refine: this.createProgram(REFINE),
      room: this.createProgram(ROOM),
      disc: this.createProgram(DISC),
      background: this.createProgram(BACKGROUND),
      streamer: this.createProgram(STREAMER),
    };
    this.camera = this.createTexture();
    this.mask = this.createTexture();
    this.image = this.createTexture();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  setImage(image: ImageBitmap) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.image);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.imageSize = { width: image.width, height: image.height };
  }

  get hasImage() { return this.imageSize !== null; }

  /** Takes the camera frame to draw: the same still picture the streamer is found in. */
  capture(frame: HTMLCanvasElement) {
    const gl = this.gl;
    this.frame = { width: frame.width, height: frame.height };
    gl.bindTexture(gl.TEXTURE_2D, this.camera);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
  }

  private sizeCanvas() {
    const { width, height } = this.frame;
    // Two pictures: next to each other when upright, one above the other when wide, to stay within canvas size limits.
    const canvasWidth = height > width ? width * 2 : width;
    const canvasHeight = height > width ? height : height * 2;
    if (this.canvas.width !== canvasWidth || this.canvas.height !== canvasHeight) {
      this.canvas.width = canvasWidth;
      this.canvas.height = canvasHeight;
    }
  }

  /** Loads the captured frame's mask and runs the passes that both outputs share. */
  prepare(mask: Uint8Array, maskSize: number, box: MaskBox, blurMode: boolean) {
    const gl = this.gl;
    const { width, height } = this.frame;
    this.sizeCanvas();
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, maskSize, maskSize, 0, gl.RED, gl.UNSIGNED_BYTE, mask);

    // Keep the refined mask at target resolution. The streamer pass's trim then erodes the
    // already-upscaled mask in camera pixels instead of eroding a 256px model mask.
    this.alpha = this.ensureTarget(this.alpha, width, height);
    this.use(this.programs.refine, this.alpha);
    this.bind(this.programs.refine, "uCamera", 0, this.camera);
    this.bind(this.programs.refine, "uMask", 1, this.mask);
    const texel = { x: 1 / (maskSize * box.width), y: 1 / (maskSize * box.height) };
    gl.uniform2f(this.programs.refine.uniform("uStep"), 0.75 * texel.x, 0.75 * texel.y);
    gl.uniform4f(this.programs.refine.uniform("uMaskBox"), box.left, box.top, box.width, box.height);
    gl.uniform2f(this.programs.refine.uniform("uMaskInset"), texel.x, texel.y);
    this.draw();

    if (!blurMode) return;
    this.room = this.ensureTarget(this.room, width >> 2, height >> 2);
    this.disc = this.ensureTarget(this.disc, width >> 2, height >> 2);
    this.use(this.programs.room, this.room);
    this.bind(this.programs.room, "uCamera", 0, this.camera);
    this.bind(this.programs.room, "uAlpha", 1, this.alpha.texture);
    this.draw();
    // A wide disc for the bokeh, then a small one to hide its sample pattern. The result ends in `room`.
    for (const [from, to, radius] of [[this.room, this.disc, 0.032], [this.disc, this.room, 0.007]] as const) {
      this.use(this.programs.disc, to);
      this.bind(this.programs.disc, "uRoom", 0, from.texture);
      const lines = Math.min(width, height);
      gl.uniform2f(this.programs.disc.uniform("uRadius"), radius * lines / width, radius * lines / height);
      this.draw();
    }
  }

  /** Draws both finished pictures in one go, the streamer sitting as `pose` says. Call once per frame, then copy them out
      with copyTo(). */
  compose(pictures: readonly [Picture, Picture], pose: Pose) {
    pictures.forEach((picture, index) => {
      this.drawBackground(picture, index);
      this.drawStreamer(picture, index, pose);
    });
  }

  /** Copies picture 0 or 1 onto a canvas of its own, resizing that canvas to match. */
  copyTo(context: CanvasRenderingContext2D, index: 0 | 1) {
    const { width, height } = this.frame;
    const target = context.canvas;
    if (target.width !== width || target.height !== height) {
      target.width = width;
      target.height = height;
    }
    const { x, top } = this.slot(index);
    context.drawImage(this.canvas, x, top, width, height, 0, 0, width, height);
  }

  private slot(index: number) {
    const { width, height } = this.frame;
    return height > width ? { x: index * width, top: 0 } : { x: 0, top: index * height };
  }

  private setViewport(index: number) {
    const { width, height } = this.frame;
    const { x, top } = this.slot(index);
    this.gl.viewport(x, this.canvas.height - top - height, width, height);
  }

  /** Draws the complete background layer. It is never moved or resized with the streamer. */
  private drawBackground({ mirrorStreamer, placement }: Picture, index: number) {
    const gl = this.gl;
    const { width, height } = this.frame;
    const { background } = this.programs;
    this.use(background, null);
    this.setViewport(index);
    this.bind(background, "uCamera", 0, this.camera);
    if (placement && this.imageSize) {
      const view = placeBackground({ width, height }, this.imageSize, placement);
      this.bind(background, "uBackground", 1, this.image);
      gl.uniform1i(background.uniform("uBlurMode"), 0);
      gl.uniform2f(background.uniform("uCenter"), view.centerX, view.centerY);
      gl.uniform2f(background.uniform("uSize"), view.width, view.height);
    } else {
      if (!this.room) return;
      this.bind(background, "uBackground", 1, this.room.texture);
      gl.uniform1i(background.uniform("uBlurMode"), 1);
      gl.uniform1i(background.uniform("uMirror"), mirrorStreamer ? 1 : 0);
    }
    this.draw();
  }

  /** Draws only the segmented streamer over the finished background, at a fixed size that never
      follows them. */
  private drawStreamer({ mirrorStreamer }: Picture, index: number, { scale, drop, left, right }: Pose) {
    const gl = this.gl;
    if (!this.alpha) return;
    const { width, height } = this.frame;
    const { streamer } = this.programs;
    const unit = Math.min(width, height) / REFERENCE_LINES;
    this.use(streamer, null);
    this.setViewport(index);
    this.bind(streamer, "uCamera", 0, this.camera);
    this.bind(streamer, "uAlpha", 1, this.alpha.texture);
    // Mirroring is deliberately scoped to the segmented camera texture. A studio picture never sees it.
    gl.uniform1i(streamer.uniform("uMirror"), mirrorStreamer ? 1 : 0);
    gl.uniform1f(streamer.uniform("uScale"), scale);
    gl.uniform1f(streamer.uniform("uDrop"), drop);
    gl.uniform4f(streamer.uniform("uSides"), left.top, left.strength, right.top, right.strength);
    gl.uniform2f(streamer.uniform("uCorner"), CORNER, CORNER * 1.5 * width / height);
    gl.uniform2f(streamer.uniform("uPixel"), 1 / width, 1 / height);
    gl.uniform2f(streamer.uniform("uSmooth"), EDGE_SMOOTH_PX * unit / width, EDGE_SMOOTH_PX * unit / height);
    gl.uniform2f(streamer.uniform("uTrim"), EDGE_TRIM_PX * unit / width, EDGE_TRIM_PX * unit / height);
    gl.uniform1f(streamer.uniform("uEdge"), EDGE_COLOR_PX * unit);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.draw();
    gl.disable(gl.BLEND);
  }

  destroy() {
    const gl = this.gl;
    for (const target of [this.alpha, this.room, this.disc]) if (target) this.deleteTarget(target);
    for (const texture of [this.camera, this.mask, this.image]) gl.deleteTexture(texture);
    for (const { program } of Object.values(this.programs)) gl.deleteProgram(program);
    // Browsers cap live WebGL contexts per page; give this one back now rather than at garbage collection.
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  private use({ program, uniform }: Program, target: Target | null) {
    const gl = this.gl;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height);
    gl.uniform1f(uniform("uFlip"), target ? 0 : 1);
  }

  private bind({ uniform }: Program, name: string, unit: number, texture: WebGLTexture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uniform(name), unit);
  }

  private draw() { this.gl.drawArrays(this.gl.TRIANGLES, 0, 3); }

  private createTexture() {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error("WebGL could not create a texture.");
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  }

  private ensureTarget(current: Target | null, width: number, height: number): Target {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    if (current?.width === w && current.height === h) return current;
    if (current) this.deleteTarget(current);
    const gl = this.gl;
    const texture = this.createTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new Error("WebGL could not create a framebuffer.");
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, width: w, height: h };
  }

  private deleteTarget(target: Target) {
    this.gl.deleteFramebuffer(target.framebuffer);
    this.gl.deleteTexture(target.texture);
  }

  private createProgram(fragment: string): Program {
    const gl = this.gl;
    const program = gl.createProgram();
    if (!program) throw new Error("WebGL could not create a program.");
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("WebGL could not create a shader.");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Virtual background shader failed: ${gl.getProgramInfoLog(program) ?? "unknown"}`);
    const locations = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      uniform: (name) => {
        if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
        return locations.get(name) ?? null;
      },
    };
  }
}
