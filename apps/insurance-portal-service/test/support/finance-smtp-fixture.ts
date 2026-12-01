import { createServer, type Socket } from 'node:net';
import { createTransport, type SendMailOptions } from 'nodemailer';

/** Accept one real SMTP envelope at loopback without forwarding it. */
export async function receiveTestReport(
  message: SendMailOptions,
): Promise<Buffer> {
  const sockets = new Set<Socket>();
  let content: Buffer | undefined;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.write('220 localhost test mailbox ready\r\n');
    let pending = '',
      data = false;
    const lines: string[] = [];
    socket.setEncoding('utf8').on('data', (chunk: string) => {
      pending += chunk;
      for (
        let end = pending.indexOf('\r\n');
        end >= 0;
        end = pending.indexOf('\r\n')
      ) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (data && line !== '.') {
          lines.push(line.replace(/^\.\./, '.'));
          continue;
        }
        if (data) {
          content = Buffer.from(lines.join('\r\n'));
          data = false;
          socket.write('250 2.0.0 Accepted\r\n');
          continue;
        }
        const command = line.split(' ')[0].toUpperCase();
        if (command === 'DATA') {
          data = true;
          socket.write('354 End with a dot\r\n');
        } else if (command === 'QUIT') {
          socket.end('221 Bye\r\n');
        } else if (
          ['EHLO', 'HELO', 'MAIL', 'RCPT', 'RSET', 'NOOP'].includes(command)
        )
          socket.write('250 localhost\r\n');
        else socket.write('502 Unsupported command\r\n');
      }
    });
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Test mailbox has no TCP listener.');
  const client = createTransport({
    host: '127.0.0.1',
    port: address.port,
    secure: false,
    ignoreTLS: true,
    name: 'finance.test',
    connectionTimeout: 10_000,
    socketTimeout: 10_000,
  });
  try {
    const delivery = await client.sendMail({
      from: 'finance@example.test',
      ...message,
    });
    if (!content || !delivery.accepted.length || delivery.rejected.length)
      throw Error('Test mailbox did not acknowledge the report.');
    return content;
  } finally {
    client.close();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => server.close(() => done()));
  }
}
