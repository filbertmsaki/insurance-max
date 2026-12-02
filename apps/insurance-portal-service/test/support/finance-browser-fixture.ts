import { spawn } from 'node:child_process';
import { join } from 'node:path';
export type FinanceBrowserJourney = (
  journey: 'cash' | 'audit' | 'finance-overview',
  actors: string[],
  data: Record<string, unknown>,
) => Promise<boolean>;

export function financeBrowserJourney(
  origin: string,
  state: (id: string) => unknown,
): FinanceBrowserJourney {
  return async (journey, actors, data) => {
    if (!process.env.FINANCE_TEST_BROWSER_DIR) return false;
    const child = spawn(
      process.execPath,
      [join(__dirname, '../finance/finance-browser-journey.mjs')],
      { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let diagnostic = '';
    child.stderr.on('data', (part) => {
      diagnostic = (diagnostic + part).slice(-2400);
    });
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) =>
        code === 0
          ? resolve()
          : reject(
              Error('Finance browser ' + journey + ' failed. ' + diagnostic),
            ),
      );
    });
    // Send the disposable local sessions on stdin so they never appear in process arguments or evidence.
    child.stdin.on('error', () => {});
    child.stdin.end(
      JSON.stringify({ origin, journey, actors: actors.map(state), data }),
    );
    await done;
    return true;
  };
}
