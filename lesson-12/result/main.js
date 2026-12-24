const canvas = document.querySelector("canvas");
const button = document.querySelector("button");
const status = document.querySelector("output");

function stop(message) {
  status.textContent = message;
  throw new Error(message);
}

if (!navigator.gpu) stop("WebGPU недоступен");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) stop("Адаптер не найден");

const device = await adapter.requestDevice();
const context = canvas.getContext("webgpu");
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device, format });

document.querySelector("img").src = "robot.svg#field";
const W = 160;
const H = 90;
const cells = new Uint32Array(W * H);

function seed() {
  for (let y = 14; y <= 56; y++) {
    cells[y * W + 54] = 1;
    cells[y * W + 64] = 1;
    if (y < 23) {
      for (let x = 55; x < 64; x++) cells[y * W + x] = 4;
    }
  }
  for (let x = 54; x <= 107; x++) cells[57 * W + x] = 1;
  for (let y = 31; y < 57; y++) {
    cells[y * W + 107] = 1;
    if (y > 34) {
      for (let x = 65; x < 107; x++) cells[y * W + x] = 3;
    }
  }
}

function makeBuffer(byteLength) {
  return device.createBuffer({
    size: byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
      | GPUBufferUsage.COPY_SRC
  });
}

let grid = makeBuffer(cells.byteLength);
let other = makeBuffer(cells.byteLength);

const shader = device.createShaderModule({
  code: `
    @vertex
    fn vertex(@builtin(vertex_index) i: u32)
        -> @builtin(position) vec4f {
      let points = array<vec2f, 3>(
        vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3)
      );
      return vec4f(points[i], 0, 1);
    }

    @group(0) @binding(0)
    var<storage, read> cells: array<u32>;

    @fragment
    fn shade(@builtin(position) pixel: vec4f)
        -> @location(0) vec4f {
      let x = u32(pixel.x) / 6u;
      let y = u32(pixel.y) / 6u;
      let kind = cells[y * 160u + x];

      let grain = (x * 17u + y * 31u + x * y) % 13u;
      let light = 0.94 + f32(grain) * 0.01;
      if (kind == 1u) {
        return vec4f(vec3f(0.51, 0.58, 0.52) * light, 1);
      }
      if (kind == 2u) {
        return vec4f(vec3f(0.91, 0.71, 0.41) * light, 1);
      }

      if (kind == 3u) {
        let water = vec3f(0.28, 0.73, 0.81);
        return vec4f(water * light, 1);
      }

      if (kind == 4u) {
        let lava = vec3f(0.93, 0.48, 0.25);
        return vec4f(lava * light, 1);
      }

      let depth = pixel.y / 540.0;
      let top = vec3f(0.06, 0.10, 0.18);
      let bottom = vec3f(0.35, 0.50, 0.55);
      let tint = mix(top, bottom, depth);
      return vec4f(tint, 0.64);
    }
  `
});

const blend = {
  color: {
    srcFactor: "src-alpha",
    dstFactor: "one-minus-src-alpha"
  },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
};

const pipeline = device.createRenderPipeline({
  layout: "auto",
  vertex: { module: shader, entryPoint: "vertex" },
  fragment: {
    module: shader, entryPoint: "shade",
    targets: [{ format, blend }]
  }
});

function makeGroup(buffer) {
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer } }]
  });
}
let group = makeGroup(grid);

function paint(color) {
  const encoder = device.createCommandEncoder();
  const view = context.getCurrentTexture().createView();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view,
      clearValue: color,
      loadOp: "clear",
      storeOp: "store"
    }]
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
}

const blue = [0.16, 0.32, 0.46, 1];
const orange = [0.68, 0.39, 0.22, 1];

let alarm = false;
function draw() {
  paint(alarm ? orange : blue);
}

function upload() {
  device.queue.writeBuffer(grid, 0, cells);
  draw();
}

let tick = 0;
let running = true;
function reset() {
  tick = 0;
  cells.fill(0);
  seed();
  walls();
  upload();
}

reset();
status.textContent = "Всё спокойно";
button.disabled = false;

button.onclick = () => {
  alarm = !alarm;
  draw();
  status.textContent = alarm ? "Тревога!" : "Всё спокойно";
};

const tools = document.createElement("div");
tools.id = "tools";
canvas.parentElement.append(tools);

function tool(label, action) {
  const item = document.createElement("button");
  item.textContent = label;
  item.onclick = action;
  tools.append(item);
  return item;
}

let material = 1;
const names = ["Ластик", "Камень", "Песок", "Вода", "Лава"];
const brushes = names.map((name, id) => {
  return tool(name, () => choose(id));
});

function choose(id) {
  material = id;
  brushes.forEach((item, i) => {
    item.setAttribute("aria-pressed", i === id);
  });
}
choose(1);

function dot(x, y) {
  for (let j = y - 1; j <= y + 1; j++) {
    for (let i = x - 1; i <= x + 1; i++) {
      if (i <= 0 || j <= 0 || i >= W - 1 || j >= H - 1) continue;
      const offset = (j * W + i) * 4;
      device.queue.writeBuffer(grid, offset, new Uint32Array([material]));
    }
  }
}

let previous = null;
function stroke(event) {
  const box = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - box.left) * W / box.width);
  const y = Math.floor((event.clientY - box.top) * H / box.height);
  if (x < 0 || y < 0 || x >= W || y >= H) {
    previous = null;
    return;
  }

  const from = previous ?? { x, y };
  const dx = x - from.x;
  const dy = y - from.y;
  const count = Math.max(1, Math.abs(dx), Math.abs(dy));
  for (let n = 0; n <= count; n++) {
    const t = n / count;
    dot(Math.round(from.x + dx * t), Math.round(from.y + dy * t));
  }
  previous = { x, y };
  draw();
}

canvas.style.touchAction = "none";
canvas.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  previous = null;
  stroke(event);
};
canvas.onpointermove = event => {
  if (canvas.hasPointerCapture(event.pointerId)) stroke(event);
};
canvas.onlostpointercapture = () => { previous = null; };

const restart = tool("Сброс", reset);

function stepCPU(data, width, height, tick) {
  const phase = tick % 2;
  for (let y = phase; y + 1 < height; y += 2) {
    for (let x = 0; x < width; x++) {
      const a = y * width + x;
      const b = a + width;
      if (data[a] === 2 && data[b] === 0) {
        data[a] = 0;
        data[b] = 2;
      }
    }
  }
}

const bindings = `
  @group(0) @binding(0)
  var<storage, read> src: array<u32>;
  @group(0) @binding(1)
  var<storage, read_write> dst: array<u32>;
  @group(0) @binding(2)
  var<uniform> frame: u32;
`;

const pairCode = (width, height) => bindings + `
  const W = ${width}u;
  const H = ${height}u;
  @compute @workgroup_size(8, 8)
  fn simulate(@builtin(global_invocation_id) id: vec3u) {
    let x = id.x;
    let y = id.y * 2u + frame % 2u;
    if (x >= W || y >= H) { return; }
    if (y == 1u) { dst[x] = src[x]; }
    let a = y * W + x;
    let b = a + W;
    if (y + 1u == H) {
      dst[a] = src[a];
      return;
    }
    let drop = src[a] == 2u && src[b] == 0u;
    dst[a] = select(src[a], src[b], drop);
    dst[b] = select(src[b], src[a], drop);
  }
`;

function makeKernel(code, width, rows) {
  const kernel = device.createComputePipeline({
    layout: "auto",
    compute: {
      module: device.createShaderModule({ code }),
      entryPoint: "simulate"
    }
  });
  const clock = device.createBuffer({
    size: 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
  });

  return (input, output, tick) => {
    device.queue.writeBuffer(clock, 0, new Uint32Array([tick]));
    const group = device.createBindGroup({
      layout: kernel.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: input } },
        { binding: 1, resource: { buffer: output } },
        { binding: 2, resource: { buffer: clock } }
      ]
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(kernel);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(
      Math.ceil(width / 8), Math.ceil(rows / 8)
    );
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
}

function walls() {
  for (let x = 0; x < W; x++) {
    cells[x] = 1;
    cells[(H - 1) * W + x] = 1;
  }
  for (let y = 0; y < H; y++) {
    cells[y * W] = 1;
    cells[y * W + W - 1] = 1;
  }
}

const blockCode = bindings + `
  const W = ${W}u;
  const H = ${H}u;

  fn flows(m: u32) -> bool {
    return m == 3u || (m == 4u && frame % 3u == 0u);
  }

  fn falls(m: u32) -> bool {
    return m == 2u || flows(m);
  }

  fn react(a: u32, b: u32) -> vec2u {
    if (a == 4u && b == 3u) { return vec2u(1u, 0u); }
    if (a == 3u && b == 4u) { return vec2u(0u, 1u); }
    return vec2u(a, b);
  }

  fn cool(tile: vec4u) -> vec4u {
    let left = react(tile.x, tile.z);
    let right = react(tile.y, tile.w);
    let top = react(left.x, right.x);
    let bottom = react(left.y, right.y);
    return vec4u(top, bottom);
  }

  fn slide(tile: vec4u) -> vec4u {
    var p = tile;
    if (falls(p.x) && p.z == 0u) {
      p.z = p.x;
      p.x = 0u;
    }
    if (falls(p.y) && p.w == 0u) {
      p.w = p.y;
      p.y = 0u;
    }

    if (falls(p.x) && p.w == 0u) {
      p.w = p.x;
      p.x = 0u;
    }
    if (falls(p.y) && p.z == 0u) {
      p.z = p.y;
      p.y = 0u;
    }
    if (flows(p.x) && p.y == 0u) {
      p.y = p.x;
      p.x = 0u;
    } else if (flows(p.y) && p.x == 0u) {
      p.x = p.y;
      p.y = 0u;
    }
    return p;
  }

  @compute @workgroup_size(8, 8)
  fn simulate(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= W / 2u || id.y >= H / 2u) { return; }
    let x = id.x * 2u + (frame / 2u) % 2u;
    let y = id.y * 2u + frame % 2u;
    let right = (x + 1u) % W;
    let below = (y + 1u) % H;
    let a = y * W + x;
    let b = y * W + right;
    let c = below * W + x;
    let d = below * W + right;
    let tile = vec4u(src[a], src[b], src[c], src[d]);
    let p = slide(cool(tile));
    dst[a] = p.x;
    dst[b] = p.y;
    dst[c] = p.z;
    dst[d] = p.w;
  }
`;

const update = makeKernel(blockCode, W / 2, H / 2);

function stepGPU() {
  update(grid, other, tick++);
  [grid, other] = [other, grid];
  group = makeGroup(grid);
}

function step() {
  stepGPU();
  draw();
}

async function readGrid(buffer) {
  const copy = device.createBuffer({
    size: buffer.size,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
  });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(buffer, 0, copy, 0, buffer.size);
  device.queue.submit([encoder.finish()]);
  await copy.mapAsync(GPUMapMode.READ);
  const result = new Uint32Array(copy.getMappedRange()).slice();
  copy.unmap();
  copy.destroy();
  return result;
}

const pause = tool("Пауза", () => {
  running = !running;
  pause.textContent = running ? "Пауза" : "Пуск";
});

const once = tool("Шаг", () => {
  running = false;
  pause.textContent = "Пуск";
  step();
});

function openLabGate() {
  reset();
  const saved = material;
  material = 0;
  dot(64, 49);
  material = saved;
  running = true;
  pause.textContent = "Пауза";
  draw();
}

const labGate = tool("Открыть", openLabGate);

setInterval(() => {
  if (running) step();
}, 40);

// Испытание. Каждый шаг занимает 40 мс игрового времени.
const STEP_MS = 40;
const LIMIT = 20_000 / STEP_MS;
let playing = false;
let finished = false;
let generation = 0;

const detector = device.createComputePipeline({
  layout: "auto",
  compute: {
    entryPoint: "check",
    module: device.createShaderModule({ code: `
      @group(0) @binding(0)
      var<storage, read> field: array<u32>;
      @group(0) @binding(1)
      var<storage, read_write> hit: u32;

      @compute @workgroup_size(1)
      fn check() {
        hit = 0u;
        for (var y = 60u; y <= 76u; y++) {
          for (var x = 74u; x <= 85u; x++) {
            if (field[y * ${W}u + x] == 4u) {
              hit = 1u;
              return;
            }
          }
        }
      }
    ` })
  }
});

const flag = makeBuffer(4);
async function touched() {
  const commands = device.createCommandEncoder();
  const pass = commands.beginComputePass();
  pass.setPipeline(detector);
  pass.setBindGroup(0, device.createBindGroup({
    layout: detector.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: grid } },
      { binding: 1, resource: { buffer: flag } }
    ]
  }));
  pass.dispatchWorkgroups(1);
  pass.end();
  device.queue.submit([commands.finish()]);
  const result = await readGrid(flag);
  return result[0] === 1;
}

// Пока строим, исходная карта хранится в cells.
function box(x, y, w, h, kind = 1) {
  for (let j = y; j < y + h; j++) {
    const start = j * W + x;
    cells.fill(kind, start, start + w);
  }
}

const budgets = [0, 8, 3, 0];
let level = 1;
let stones = 0;

function buildMine() {
  cells.fill(0);
  walls();
  box(68, 77, 24, 13);
  if (level === 1) {
    box(73, 12, 3, 43);
    box(84, 12, 3, 43);
    box(76, 14, 8, 11, 4);
    for (let i = 0; i < 5; i++) {
      box(27 + 6 * i, 28 + 6 * i, 20, 3);
      box(113 - 6 * i, 28 + 6 * i, 20, 3);
    }
    return;
  }
  // Два следующих зала шире на четыре клетки.
  box(71, 12, 3, 43);
  box(86, 12, 3, 43);
  box(74, 14, 12, 11, 4);
  if (level === 2) {
    box(81, 12, 2, 43);
    box(43, 42, 28, 3);
    box(43, 26, 3, 16);
    box(89, 42, 28, 3);
    box(114, 26, 3, 16);
    box(90, 37, 24, 5, 2);
  } else {
    // Сужаем горловину до четырёх клеток.
    box(74, 12, 4, 43);
    box(82, 12, 4, 43);
    for (const x of [46, 89]) {
      box(x, 29, 25, 23, 3);
      box(x, 52, 25, 3);
    }
    box(43, 26, 3, 29);
    box(114, 26, 3, 29);
  }
}

function openGate() {
  if (playing || finished || gate.disabled) return;
  if (level === 2) {
    box(71, 25, 3, 9, 0);
    box(74, 34, 7, 2);
  } else if (level === 3) {
    box(71, 30, 7, 22, 0);
    box(82, 30, 7, 22, 0);
  }
  gate.disabled = true;
  status.textContent = level === 2
    ? "Перекрой правый канал" : "Запусти воду и лаву";
  upload();
}

const labControls = [...tools.children];
const modePicker = document.createElement("select");
modePicker.setAttribute("aria-label", "Выбрать режим");
modePicker.add(new Option("Песочница", "0"));
for (let n = 1; n <= 3; n++) {
  modePicker.add(new Option("Уровень " + n, n));
}
modePicker.add(new Option("CPU и GPU", "4"));
modePicker.value = "1";
tools.prepend(modePicker);
const startRound = tool("Старт", () => {
  playing = true;
  alarm = true;
  startRound.disabled = true;
  gate.disabled = true;
  lastTime = performance.now();
  elapsed = 0;
  clock();
  draw();
});
const retry = tool("Заново", prepare);
const gate = tool("Открыть затвор", openGate);
const stock = document.createElement("span");
tools.append(stock);
function showStock() {
  stock.textContent = "Камень " + stones + "/" + budgets[level];
}
modePicker.onchange = prepare;

function prepare() {
  generation++;
  playing = false;
  finished = false;
  level = Number(modePicker.value);
  const bench = level === 4;
  small.hidden = large.hidden = !bench;
  const lab = level === 0;
  stones = budgets[level] ?? 0;
  gate.hidden = level < 2 || bench;
  gate.disabled = false;
  stock.hidden = stones === 0;
  showStock();
  for (const item of labControls) item.hidden = !lab;
  startRound.hidden = retry.hidden = lab || bench;
  startRound.disabled = false;
  button.hidden = !lab;
  alarm = false;
  if (lab) {
    running = true;
    pause.textContent = "Пауза";
    status.textContent = "Песочница";
    reset();
    return;
  }
  running = false;
  tick = 0;
  if (bench) {
    cells.fill(0);
    seed();
    walls();
    upload();
    status.textContent = "Выбери размер для сравнения";
    return;
  }
  buildMine();
  device.queue.writeBuffer(other, 0, cells);
  upload();
  const hints = [
    "",
    "Нарисуй перемычку через шахту",
    "Отведи поток и закрой второй канал",
    "Пусти воду навстречу лаве"
  ];
  status.textContent = hints[level];
}

// Своя кисть испытания. Рисуем только до старта.
let lastPoint;
function build(event) {
  if (modePicker.value === "0") return;
  event.stopImmediatePropagation();
  if (level === 4) return;
  if (playing || finished || !(event.buttons & 1)) return;
  if (!event.isPrimary) return;
  if (event.type === "pointermove"
      && !canvas.hasPointerCapture(event.pointerId)) return;
  if (event.type === "pointerdown") {
    lastPoint = null;
    canvas.setPointerCapture(event.pointerId);
  }
  const r = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - r.left) * W / r.width);
  const y = Math.floor((event.clientY - r.top) * H / r.height);
  const [a, b] = lastPoint || [x, y];
  const n = Math.max(1, Math.abs(x - a), Math.abs(y - b));
  for (let i = 1; i <= n; i++) {
    place(Math.round(a + (x - a) * i / n),
          Math.round(b + (y - b) * i / n));
  }
  lastPoint = [x, y];
  upload();
}
canvas.addEventListener("pointerdown", build, true);
canvas.addEventListener("pointermove", build, true);

function place(x, y) {
  if (x < 0 || x >= W || y < 25 || y >= 55) return;
  const index = y * W + x;
  if (stones === 0 || cells[index] !== 0) return;
  cells[index] = 1;
  stones--;
  showStock();
}

function clock() {
  const seconds = Math.ceil((LIMIT - tick) * STEP_MS / 1000);
  status.textContent = "До эвакуации " + seconds + " с";
}

let elapsed = 0;
let lastTime = performance.now();
async function frame(now) {
  if (playing) {
    elapsed += Math.max(0, Math.min(200, now - lastTime));
    lastTime = now;
    while (elapsed >= STEP_MS) {
      elapsed -= STEP_MS;
      const id = generation;
      stepGPU();
      const lost = await touched();
      if (generation !== id) break;
      clock();
      if (lost || tick >= LIMIT) {
        playing = false;
        finished = true;
        alarm = lost;
        status.textContent = lost ? "Лава у робота" : "Робот спасён!";
        break;
      }
    }
    if (modePicker.value !== "0") draw();
  }
  requestAnimationFrame(frame);
}

// Измеряем вертикальное падение из уроков 5 и 6.
const small = tool("100 × 100", () => compareSize(100));
const large = tool("1000 × 1000", () => compareSize(1000));

function median(values) {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

async function race(size) {
  const count = 32;
  const initial = new Uint32Array(size * size);
  for (let i = 0; i < initial.length; i++) {
    if (i % 7 === 0) initial[i] = 2;
    if (i % 101 === 0) initial[i] = 1;
  }
  const a = makeBuffer(initial.byteLength);
  const b = makeBuffer(initial.byteLength);
  const advance = makeKernel(pairCode(size, size), size, size / 2);

  const cpu = [];
  const gpu = [];
  try {
    // Копирование и загрузка исходных данных до запуска часов.
    for (let run = 0; run <= 5; run++) {
      const field = initial.slice();
      device.queue.writeBuffer(a, 0, initial);
      await device.queue.onSubmittedWorkDone();

      const t0 = performance.now();
      for (let i = 0; i < count; i++) {
        stepCPU(field, size, size, i);
      }
      const cpuMs = performance.now() - t0;

      let input = a, output = b;
      const t1 = performance.now();
      for (let i = 0; i < count; i++) {
        advance(input, output, i);
        [input, output] = [output, input];
      }
      await device.queue.onSubmittedWorkDone();
      const gpuMs = performance.now() - t1;

      // Нулевой прогон — прогрев с проверкой, без записи в выборку.
      if (run === 0) {
        const result = await readGrid(input);
        if (!result.every((v, i) => v === field[i])) {
          throw new Error("Поля не совпали");
        }
      } else {
        cpu.push(cpuMs);
        gpu.push(gpuMs);
      }
    }
    return [median(cpu), median(gpu)];
  } finally {
    a.destroy();
    b.destroy();
  }
}

async function compareSize(size) {
  modePicker.disabled = small.disabled = large.disabled = true;
  status.textContent = "Сверяем поля и измеряем время…";
  try {
    const [cpu, gpu] = await race(size);
    const ms = x => (x < 0.1 ? "<0,1" : x.toFixed(1)) + " мс";
    status.textContent = size + "² · CPU " + ms(cpu)
      + " · GPU " + ms(gpu);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    modePicker.disabled = small.disabled = large.disabled = false;
  }
}

prepare();
requestAnimationFrame(frame);
