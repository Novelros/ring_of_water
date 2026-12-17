class GameControls {
  constructor(game) {
    this.game = game;
    this.canvas = game.canvas;
    this.bindPauseButton();
    this.bindPumpButtons();
    this.bindCanvas();
    this.bindKeyboard();
    this.bindLifecycle();
  }

  bindPauseButton() {
    this.game.pauseButton.addEventListener('click', () => this.game.togglePause());
  }

  bindPumpButtons() {
    this.game.pumpButtons.forEach((button, side) => {
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        this.game.activate(side, `button-${event.pointerId}`);
      });
      const release = (event) => this.game.deactivate(side, `button-${event.pointerId}`);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    });
  }

  bindCanvas() {
    this.canvas.addEventListener('pointerdown', (event) => {
      if (this.game.state !== 'playing') return;
      event.preventDefault();
      this.canvas.setPointerCapture(event.pointerId);
      const side = 0;
      this.canvas.dataset[`pointer${event.pointerId}`] = side;
      this.game.activate(side, `canvas-${event.pointerId}`);
    });

    const releaseCanvas = (event) => {
      const side = Number(this.canvas.dataset[`pointer${event.pointerId}`]);
      if (side === 0 || side === 1) {
        this.game.deactivate(side, `canvas-${event.pointerId}`);
        delete this.canvas.dataset[`pointer${event.pointerId}`];
      }
    };
    this.canvas.addEventListener('pointerup', releaseCanvas);
    this.canvas.addEventListener('pointercancel', releaseCanvas);
    this.canvas.addEventListener('lostpointercapture', releaseCanvas);
  }

  bindKeyboard() {
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Escape' || event.code === 'KeyP') {
        event.preventDefault();
        if (!event.repeat) this.game.togglePause();
        return;
      }
      if (event.target instanceof HTMLButtonElement && (event.code === 'Space' || event.code === 'Enter')) return;
      if (event.code !== 'Space') return;
      event.preventDefault();
      this.game.activate(0, `key-${event.code}`);
    });

    window.addEventListener('keyup', (event) => {
      if (event.code !== 'Space') return;
      this.game.deactivate(0, `key-${event.code}`);
    });
  }

  bindLifecycle() {
    window.addEventListener('blur', () => {
      this.game.clearInputs();
      this.game.audio.silence();
    });
    document.addEventListener('visibilitychange', () => {
      this.game.clearInputs();
      this.game.audio.silence();
      this.game.lastTime = performance.now();
      this.game.accumulator = 0;
    });
  }
}
