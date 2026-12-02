import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

import { FakeBroadcastChannel } from './fake-broadcast-channel';

beforeEach(() => {
  FakeBroadcastChannel.reset();
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
});

afterEach(() => {
  cleanup();
  // Las preferencias de idioma no deben filtrarse entre pruebas.
  window.localStorage.clear();
});

// jsdom no implementa el desplazamiento ni el lienzo y avisa por stderr en cada llamada (más de mil
// líneas por corrida, que tapan las fallas reales). Se simulan sin efecto: las pruebas que dependen
// del lienzo lo sustituyen con su propio `vi.spyOn`.
window.scrollTo = () => undefined;
HTMLCanvasElement.prototype.getContext = () => null;

// `findBy*` y `waitFor` esperan 1 s por defecto: poco si la máquina está saturada.
configure({ asyncUtilTimeout: 8_000 });
