// BoswellOS two-step sign-in (AGPL-3.0). Test helpers only: an in-memory store
// that behaves like the SQL one, with the row lock modelled as a queue, so two
// requests for the same person run one after the other.
import * as OTPAuth from 'otpauth';
import { MfaRow, StateRow, TwoStepStore, TwoStepTx } from './two-step.repo';

export class FakeStore implements TwoStepStore {
  states = new Map<string, StateRow>();
  mfa = new Map<string, MfaRow & { workspaceId?: string }>();
  private queue: Promise<unknown> = Promise.resolve();
  transactions = 0;

  async transaction<T>(fn: (tx: TwoStepTx) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      this.transactions++;
      return fn(this.tx());
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async readMfa(userId: string) {
    const r = this.mfa.get(userId);
    return r ? { ...r, backupCodes: [...r.backupCodes] } : null;
  }

  private tx(): TwoStepTx {
    return {
      lockState: async (id) => {
        if (!this.states.has(id)) {
          this.states.set(id, { lastUsedStep: null, failedAttempts: 0, windowStartedAt: null, lockedUntil: null });
        }
        return { ...this.states.get(id)! };
      },
      saveState: async (id, s) => void this.states.set(id, { ...s }),
      lockMfa: async (id) => {
        const r = this.mfa.get(id);
        return r ? { ...r, backupCodes: [...r.backupCodes] } : null;
      },
      setBackupCodes: async (id, hashes) => void (this.mfa.get(id)!.backupCodes = [...hashes]),
      startPending: async (id, workspaceId, secret) => {
        const r = this.mfa.get(id);
        if (r?.isEnabled) return false;
        this.mfa.set(id, { secret, isEnabled: false, backupCodes: [], workspaceId });
        return true;
      },
      activate: async (id, hashes) => {
        const r = this.mfa.get(id)!;
        r.isEnabled = true;
        r.backupCodes = [...hashes];
      },
      remove: async (id) => void this.mfa.delete(id),
    };
  }
}

export function appCode(secretBase32: string, timeMs: number): string {
  return new OTPAuth.TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  }).generate({ timestamp: timeMs });
}
