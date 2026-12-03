import './styles/hud.css';
import './styles/controller.css';
import { GameEngine } from './game/GameEngine';
import { PhoneGamepadApp } from './controller/PhoneGamepadApp';

const params = new URLSearchParams(window.location.search);
const controllerCode = params.get('controller');

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;

if (controllerCode && hudRoot) {
  // Dedicated low-latency USB / Local Phone Gamepad mode
  if (canvas) canvas.style.display = 'none';
  document.title = `VANGUARD USB PAD #${controllerCode.toUpperCase()}`;
  new PhoneGamepadApp(hudRoot, controllerCode);
} else if (canvas && hudRoot) {
  new GameEngine(canvas, hudRoot);
}
