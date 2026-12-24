# Урок 12. WebGPU против JavaScript. Как сравнить скорость CPU и GPU в браузерной игре

[Весь курс](../README.md) · [Старт](start/) · [Готовый код](result/main.js)

Сравни вертикальное падение песка на двух размерах поля. Проверь совпадение клеток и измерь время 32 шагов без отрисовки. Пройди три уровня готовой игры.

## Перед началом

Если продолжаешь с урока 11, оставь свою папку «Моя игра». Для отдельного старта сделай копию [папки `start`](start/). Работай в копии, чтобы можно было начать заново.

Открой терминал в папке с `server.mjs`. Если сервер уже запущен из неё, оставь его работать. Иначе запусти его с помощью [Node.js LTS](https://nodejs.org/ru/download).

```sh
node server.mjs
```

Открой [localhost:8080](http://localhost:8080/) в Chrome с поддержкой WebGPU. Меняем только `main.js`. Номера строк относятся к [исходному файлу](start/main.js). После правок они сдвигаются, поэтому ищи нужное место по коду. Сохрани файл и обнови страницу после всех шагов.

## 1. Добавляем режим сравнения

В меню после трёх уровней добавь режим 4. Оставим игровой режим выбранным по умолчанию.

Вставь перед `modePicker.value = "1";` (см. [строку 595](start/main.js#L595)).

```js
modePicker.add(new Option("CPU и GPU", "4"));
```

## 2. Меняем набор кнопок

В `prepare` после чтения номера режима показываем две кнопки замера только в режиме 4. Объявим их ниже, до первого вызова `prepare()`. Для режима сравнения бюджет не задан, поэтому запас будет равен нулю.

Замени [строки 621–623](start/main.js#L621-L623), начиная с `const lab = level === 0;`. Остановись перед `gate.disabled = false;`.

```js
  const bench = level === 4;
  small.hidden = large.hidden = !bench;
  const lab = level === 0;
  stones = budgets[level] ?? 0;
  gate.hidden = level < 2 || bench;
```

## 3. Прячем управление раундом

Кнопки старта и сброса раунда не понадобятся ни в песочнице, ни в режиме измерения.

Замени [строку 628](start/main.js#L628) с `startRound.hidden = retry.hidden = lab;`.

```js
  startRound.hidden = retry.hidden = lab || bench;
```

## 4. Останавливаем игру на время опыта

В `prepare` сразу после сброса `tick` рисуем знакомую шахту. Тестовые поля отдельно создадим в памяти. Сама картинка в замер не попадёт.

Вставь перед `buildMine();` (см. [строку 641](start/main.js#L641)).

```js
  if (bench) {
    cells.fill(0);
    seed();
    walls();
    upload();
    status.textContent = "Выбери размер для сравнения";
    return;
  }
```

## 5. Отключаем строительство

В функции `build` сразу после остановки распространения события выходим из обработчика, если выбрано сравнение.

Вставь перед `if (playing || finished || !(event.buttons & 1)) return;` (см. [строку 658](start/main.js#L658)).

```js
  if (level === 4) return;
```

## 6. Запускаем одинаковый расчёт на CPU и GPU

Вставь код до первого самостоятельного вызова `prepare();` внизу файла. Добавим выбор размера и функцию медианы. Из пяти упорядоченных чисел берём третье.

Вставь перед `prepare();` (см. [строку 721](start/main.js#L721)). Следующие части идут подряд до конца этого шага.

```js
// Измеряем вертикальное падение из уроков 5 и 6.
const small = tool("100 × 100", () => compareSize(100));
const large = tool("1000 × 1000", () => compareSize(1000));

function median(values) {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}
```

### Сравнимые условия

Возвращаемся к вертикальным парам, поскольку у них есть обе реализации. Оба варианта получают копии одного начального поля и выполняют 32 шага. Сначала прогреваем и сверяем результат по клеткам.

```js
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
```

### Прогрев и пять замеров

В каждом повторе загрузка исходных данных завершается до начала отсчёта. Время GPU включает подготовку команд и ожидание их завершения. Нулевой повтор исключаем. Сверка и копирование результата на процессор в замер не входят.

```js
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
```

### Результаты в браузере

Во время замеров отключаем переключатели. При любом исходе, даже если проверка не прошла, `finally` вернёт управление.

```js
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
```

## Проверь себя

Выбери «CPU и GPU» и проведи опыт для обоих размеров поля. Запиши по две медианы для каждого размера. Время измеряется в миллисекундах за 32 шага. Затем вернись к уровням и спаси робота.

Здесь сравнивается только вертикальное падение из уроков 5 и 6. Меньшее время означает более быстрое выполнение конкретного опыта на этом устройстве. Утверждать, что так же ускорится вся игра, по этому тесту нельзя.

## Задание

Что означают числа над шахтой? Сравни сетки 100 × 100 и 1000 × 1000. Почему в миллионе клеток нет миллиона песчинок?

<details>
<summary>Показать решение</summary>

Выбери режим «CPU и GPU» и нажми по очереди обе кнопки. Сравни медианы времени 32 шагов отдельно для каждого размера. В одном миллионе клеток правила расстановки оставляют 141 443 песчинки, часть мест занята камнем, остальные пустуют. Это замер конкретной реализации в твоём браузере.

</details>

Если что-то пошло не так, открой консоль браузера, прочитай первую ошибку и сверь изменённый участок с [решением](result/main.js).

[Открыть папку готовой игры](../game/)
