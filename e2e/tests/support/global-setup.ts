import { forgetRootSecretFile } from './identity-helpers.js';

/** Cada corrida parte sin clave guardada: la pila de pruebas siempre arranca con una organización nueva. */
export default function globalSetup(): void {
  forgetRootSecretFile();
}
