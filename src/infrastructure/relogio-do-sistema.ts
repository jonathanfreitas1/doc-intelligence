import type { Relogio } from '../ports/relogio.js';

export class RelogioDoSistema implements Relogio {
  agora(): Date {
    return new Date();
  }
}
