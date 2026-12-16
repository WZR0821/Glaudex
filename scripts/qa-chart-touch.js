// Chromium 真实触摸序列，覆盖手指沿图表连续移动，避免 .click() 掩盖移动端手势问题。
async function checkChartDrag(window, range, selector) {
  const debuggerApi = window.webContents.debugger;
  const inspect = (source) => window.webContents.executeJavaScript(source);
  const points = await inspect(`(() => {
    const marks = [...document.querySelectorAll('${selector}'.replace('.active', ''))];
    const indices = '${range}' === 'month' ? [0, 4, 9, 19, 29] : [0, Math.floor(marks.length / 2), marks.length - 1];
    return indices.map((i) => {
      const mark = marks[i], box = mark.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, key: mark.dataset.bucket || mark.dataset.day };
    });
  })()`);
  const send = (type, point) => debuggerApi.sendCommand('Input.dispatchTouchEvent', {
    type, touchPoints: point ? [{ x: point.x, y: point.y, id: 1 }] : []
  });
  debuggerApi.attach('1.3');
  try {
    let previous = null;
    for (const point of points) {
      await send(previous ? 'touchMove' : 'touchStart', point);
      // A dispatched input can arrive after the next frame under CPU load.
      // Wait for this exact bucket before checking geometry and accessibility.
      const deadline = Date.now() + 1200;
      let result;
      do {
        await new Promise((resolve) => setTimeout(resolve, 32));
        result = await inspect(`(() => {
        const cell = document.querySelector('[aria-describedby="tokenTip"]');
        const tip = document.getElementById('tokenTip');
        const bounds = tip.getBoundingClientRect(), controls = document.getElementById('tokenRange').getBoundingClientRect();
        return {
          key: cell?.dataset.bucket || cell?.dataset.day, x: bounds.left, open: !tip.hidden,
          title: tip.querySelector('strong')?.textContent === (cell?.dataset.title || cell?.dataset.day),
          clear: bounds.bottom <= controls.top || bounds.top >= controls.bottom
        };
      })()`);
      } while (Date.now() < deadline && (!result.open || result.key !== point.key));
      if (!result.open || !result.clear || !result.title || result.key !== point.key
        || (previous && point.x > previous.pointerX + 2 && result.x <= previous.x)) {
        throw new Error(`${range} touch tracking failed: ${JSON.stringify({ point, result, previous })}`);
      }
      previous = { x: result.x, pointerX: point.x };
    }
    await send('touchEnd');
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (await inspect('document.getElementById("tokenTip").hidden')) throw new Error(range + ' touch release lost tooltip');
    await send('touchStart', { x: 12, y: 16 });
    await send('touchEnd');
    if (!await inspect('document.getElementById("tokenTip").hidden')) throw new Error(range + ' outside tap did not dismiss');
  } finally {
    debuggerApi.detach();
  }
}
module.exports = { checkChartDrag };
