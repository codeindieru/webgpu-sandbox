# Урок 6. Вычислительный шейдер WebGPU. Как перенести физику песка на видеокарту

[Весь курс](../README.md) · [Старт](start/) · [Готовый код](result/main.js)

Перенесём падение песка на видеокарту. Старый расчёт на JavaScript оставим для проверки. Так можно будет сравнить каждую клетку даже тогда, когда две картинки выглядят одинаково.

## Перед началом

Если продолжаешь с урока 5, оставь свою папку «Моя игра». Для отдельного старта сделай копию [папки `start`](start/). Работай в копии, чтобы можно было начать заново.

Открой терминал в папке с `server.mjs`. Если сервер уже запущен из неё, оставь его работать. Иначе запусти его с помощью [Node.js LTS](https://nodejs.org/ru/download).

```sh
node server.mjs
```

Открой [localhost:8080](http://localhost:8080/) в Chrome с поддержкой WebGPU. Меняем только `main.js`. Номера строк относятся к [исходному файлу](start/main.js). После правок они сдвигаются, поэтому ищи нужное место по коду. Сохрани файл и обнови страницу после всех шагов.

## 1. Готовим два буфера

Если одна пара ещё читает старые данные, а другая уже пишет новые, важно различать состояния. `grid` хранит текущее поле, `other` примет результат шага. Размеры одинаковы, поэтому буферы можно менять ролями.

Замени [строки 41–46](start/main.js#L41-L46), начиная с `const grid = device.createBuffer({`. Остановись перед `const shader = device.createShaderModule({`.

```js
function makeBuffer(byteLength) {
  return device.createBuffer({
    size: byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
      | GPUBufferUsage.COPY_SRC
  });
}

let grid = makeBuffer(cells.byteLength);
let other = makeBuffer(cells.byteLength);
```

## 2. Рисуем прямо в текущем буфере

В `dot` записываем только одну клетку за вызов `writeBuffer`. Умножаем её индекс на 4, поскольку смещение задаётся в байтах.

Замени [строку 191](start/main.js#L191) с `cells[j * W + i] = material;`.

```js
      const offset = (j * W + i) * 4;
      device.queue.writeBuffer(grid, offset, new Uint32Array([material]));
```

## 3. Сохраняем изменения физики

В самом конце `stroke` надо только перерисовать поле. Повторная загрузка всего массива с процессора затёрла бы движение на видеокарте.

Замени [строку 215](start/main.js#L215) с `upload();`.

```js
  draw();
```

## 4. Описываем работу одного запуска

Сохрани `stepCPU` для проверки. В новом модуле первое место занимает исходное поле, второе — результат, третье — счётчик. Для одной вертикальной пары вычисляем индексы и записываем обе клетки. В нечётной фазе первая и последняя строки могут остаться без пары. Копируем их отдельно, иначе в новый кадр попадут значения двухшаговой давности.

Вставь перед `function step() {` (см. [строку 246](start/main.js#L246)). Следующие части идут подряд до конца этого шага.

```js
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
```

### Запуск шейдера

Собираем вычислительный конвейер и небольшой буфер для номера шага. В одной рабочей группе 8 × 8 запусков. Для 160 столбцов и 45 пар рядов понадобится 20 × 6 групп. Лишние запуски останавливает проверка координат.

```js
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
```

### Обмен буферов

После расчёта меняем буферы ролями. Команда `group = makeGroup(grid);` подключает к отрисовке текущий буфер. Если при запуске пропустить эту строку, отрисовка останется привязана к первому буферу. После первого шага увидим стартовую картинку, ведь результат записан во второй буфер. После второго шага увидим результат сразу двух шагов, потому что теперь мы записали его в первый буфер.

```js
const update = makeKernel(pairCode(W, H), W, H / 2);

function stepGPU() {
  update(grid, other, tick++);
  [grid, other] = [other, grid];
  group = makeGroup(grid);
}
```

## 5. Меняем шаг и читаем снимок

Во время игры выполняем шаг на GPU и выводим результат. Только для проверки копируем поле в буфер, доступный процессору. `slice()` сохранит снимок после `unmap()`.

Замени [строки 246–250](start/main.js#L246-L250), начиная с `function step() {`. Остановись перед `const pause = tool("Пауза", () => {`.

```js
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
```

## 6. Сверяем две реализации

Сначала сбрасываем карту. CPU получает собственную копию. Сохраняем результаты после шагов 1, 2 и 100, затем проверяем все клетки, включая края. Команду копирования отправляем, пока буфер всё ещё хранит нужный кадр.

Вставь перед `setInterval(() => {` (см. [строку 262](start/main.js#L262)).

```js
async function compare() {
  running = false;
  pause.textContent = "Пуск";
  reset();
  const cpu = cells.slice();
  const checks = [];
  for (let i = 0; i < 100; i++) {
    stepCPU(cpu, W, H, i);
    stepGPU();
    if ([1, 2, 100].includes(i + 1)) {
      checks.push({ n: i + 1, ref: cpu.slice(), gpu: readGrid(grid) });
    }
  }
  draw();
  const labels = [];
  for (const { n, ref, gpu } of checks) {
    const data = await gpu;
    const ok = data.every((v, j) => v === ref[j]);
    labels.push(n + (ok ? " ✓" : " ×"));
  }
  status.textContent = "CPU и GPU · " + labels.join("    ");
}

tool("Сверить", compare);
```

## Проверь себя

Нажми «Сверить». Игра сотрёт твой рисунок и восстановит исходную карту. Процессор и видеокарта выполнят по 100 шагов с одинакового старта. После проверки игра останется на паузе.

Надпись `CPU и GPU · 1 ✓ 2 ✓ 100 ✓` показывает результат трёх проверок. Первая галочка означает, что после одного шага все 14 400 клеток совпали. Вторая подтверждает совпадение всех клеток после двух шагов, третья — после ста. Даже одно различие даст `×` рядом с номером шага.

В чаше ты увидишь прямоугольник песка. Это ожидаемый результат. Песчинки пока падают строго вниз, и каждый столбик сохраняет свою высоту. В седьмом уроке добавим скатывание по диагонали, чтобы получилась горка.

Расхождение на втором шаге? В фазе со сдвигом скопируй обе строки без пары. Если при нажатии «Шаг» изображение обновляется через раз, проверь `group = makeGroup(grid);` после обмена буферов.

Нажми «Пуск» и порисуй песком. Ранее упавшие песчинки должны остаться в чаше.

## Задание

Как получить снимки после первого, второго и сотого шага, если цикл начинается с нуля?

<details>
<summary>Показать решение</summary>

После выполнения обоих шагов проверь `[1, 2, 100].includes(i + 1)`. Для CPU сохрани `cpu.slice()`, для GPU вызови `readGrid(grid)` до запуска следующего шага. После обновления нажми «Сверить». Должны появиться три галочки.

</details>

Если что-то пошло не так, открой консоль браузера, прочитай первую ошибку и сверь изменённый участок с [решением](result/main.js).

[Следующий урок →](../lesson-07/README.md)
