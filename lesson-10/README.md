# Урок 10. Игровой цикл на JavaScript и WebGPU. Как спасти робота за 20 секунд

[Весь курс](../README.md) · [Старт](start/) · [Готовый код](result/main.js)

Превратим песочницу в игру. Нарисуй каменную перемычку, запусти отсчёт и защити робота от лавы на 20 игровых секунд.

## Перед началом

Если продолжаешь с урока 9, оставь свою папку «Моя игра». Для отдельного старта сделай копию [папки `start`](start/). Работай в копии, чтобы можно было начать заново.

Открой терминал в папке с `server.mjs`. Если сервер уже запущен из неё, оставь его работать. Иначе запусти его с помощью [Node.js LTS](https://nodejs.org/ru/download).

```sh
node server.mjs
```

Открой [localhost:8080](http://localhost:8080/) в Chrome с поддержкой WebGPU. Меняем только `main.js`. Номера строк относятся к [исходному файлу](start/main.js). После правок они сдвигаются, поэтому ищи нужное место по коду. Сохрани файл и обнови страницу после всех шагов.

## 1. Отделяем раунд от песочницы

Сохрани старый таймер песочницы. В режиме испытания выключим его переменной `running`. На игру даём 20 000 миллисекунд, то есть 500 шагов по 40 миллисекунд.

Добавь в самый конец файла. Следующие части идут подряд до конца этого шага.

```js
// Испытание. Каждый шаг занимает 40 мс игрового времени.
const STEP_MS = 40;
const LIMIT = 20_000 / STEP_MS;
let playing = false;
let finished = false;
let generation = 0;
```

### Поиск лавы у корпуса

Проверяем область корпуса. Прямоугольник охватывает столбцы 74–85 и ряды 60–76. Если найдём хотя бы одну четвёрку, сразу запишем единицу. Здесь работает один запуск шейдера на всю область.

```js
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
```

### Чтение одного числа

После шага читаем только один флаг размером четыре байта. Функция `readGrid` из шестого урока умеет читать буферы разной длины.

```js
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
```

### Стены и платформа

Собираем карту из прямоугольников. Пятый аргумент задаёт материал. Если его пропустить, получим камень.

```js
function box(x, y, w, h, kind = 1) {
  for (let j = y; j < y + h; j++) {
    const start = j * W + x;
    cells.fill(kind, start, start + w);
  }
}

function buildMine() {
  cells.fill(0);
  walls();
  box(68, 77, 24, 13);
  box(73, 12, 3, 43);
  box(84, 12, 3, 43);
  box(76, 14, 8, 11, 4);
  // Два выступа по краям шахты.
  for (let i = 0; i < 5; i++) {
    box(27 + 6 * i, 28 + 6 * i, 20, 3);
    box(113 - 6 * i, 28 + 6 * i, 20, 3);
  }
}
```

### Выбор режима

Запомним кнопки песочницы, прежде чем добавим переключатель режимов. Нажатие «Старт» включает сигнал, обнуляет остаток времени и запускает отсчёт.

```js
const labControls = [...tools.children];
const modePicker = document.createElement("select");
modePicker.setAttribute("aria-label", "Выбрать режим");
modePicker.add(new Option("Песочница", "0"));
modePicker.add(new Option("Испытание", "1"));
modePicker.value = "1";
tools.prepend(modePicker);
const startRound = tool("Старт", () => {
  playing = true;
  alarm = true;
  startRound.disabled = true;
  lastTime = performance.now();
  elapsed = 0;
  clock();
  draw();
});
const retry = tool("Заново", prepare);
modePicker.onchange = prepare;
```

### Подготовка раунда

В `prepare()` сначала выбираем режим. Для песочницы вызываем `reset()`. Эта функция обнуляет счётчик и через `upload()` загружает карту только в `grid`. Затем `return` завершает подготовку. Для испытания останавливаем песочницу, обнуляем счётчик и строим шахту. Заполняем оба буфера одной картой. В `other` пишем командой `writeBuffer`, в `grid` — через `upload()`. По номеру `generation` отличим ответ о столкновении из старого раунда.

```js
function prepare() {
  generation++;
  playing = false;
  finished = false;
  const lab = modePicker.value === "0";
  for (const item of labControls) item.hidden = !lab;
  startRound.hidden = retry.hidden = lab;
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
  buildMine();
  device.queue.writeBuffer(other, 0, cells);
  upload();
  status.textContent = "Закрой шахту камнем и нажми «Старт»";
}

// Своя кисть испытания. Рисуем только до старта.
let lastPoint;
```

### Строительство до старта

Строим только до запуска. В режиме игры перехватываем нажатие раньше обычной кисти. По линии кладём по одному камню в свободную клетку. Выше 25-го и ниже 54-го ряда строить нельзя.

```js
function build(event) {
  if (modePicker.value === "0") return;
  event.stopImmediatePropagation();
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
  if (cells[index] === 0) cells[index] = 1;
}
```

### Таймер и проверка победы

Считаем шаги, а не кадры. Если браузер задержал отрисовку, выполняем несколько шагов подряд. Ограничиваем добавку времени 200 миллисекундами. После длинной паузы раунд может продлиться дольше 20 секунд реального времени. Сначала проверяем столкновение, затем победу.

```js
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

prepare();
requestAnimationFrame(frame);
```

## Проверь себя

Начни раунд без защиты. После поражения нажми «Заново». Протяни горизонтальную линию от одной стенки шахты до другой примерно посередине высоты. Нажми «Старт». Теперь можно дождаться эвакуации.

Строить можно до старта, в рядах с 25-го по 54-й. Ставь камень туда, где пусто. Если оставишь щель, лава пройдёт сквозь неё.

## Задание

Что засчитать, если лава коснулась робота на последнем шаге?

<details>
<summary>Показать решение</summary>

Выбери поражение, если `lost` истинно, даже когда `tick` уже равен `LIMIT`. Проверь оба исхода. Без стены робот проиграет. До старта проведи поперёк шахты от левой стенки до правой, и робот дождётся эвакуации.

</details>

Если что-то пошло не так, открой консоль браузера, прочитай первую ошибку и сверь изменённый участок с [решением](result/main.js).

[Следующий урок →](../lesson-11/README.md)
