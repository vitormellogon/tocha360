// Uso: npm run create-admin -- <utilizador> ["Nome a mostrar"]
// Pede a palavra-passe sem a mostrar. Se o utilizador já existir, muda-lhe a palavra-passe.
// Para automatizar (ex.: Docker), pode definir ADMIN_PASSWORD no ambiente.
import readline from 'node:readline';
import { createUser } from '../server/auth.js';

const [username, name] = process.argv.slice(2);
if (!username) {
  console.error('Uso: npm run create-admin -- <utilizador> ["Nome a mostrar"]');
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.startsWith(question)) rl.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const password = process.env.ADMIN_PASSWORD || (await askHidden('Palavra-passe (mín. 10 caracteres): '));
if (!process.env.ADMIN_PASSWORD) {
  const again = await askHidden('Repita a palavra-passe: ');
  if (again !== password) {
    console.error('As palavras-passe não coincidem.');
    process.exit(1);
  }
}

try {
  const r = createUser(username, name, password, 'admin');
  console.log(r.created ? `Administrador "${username}" criado.` : `Palavra-passe de "${username}" atualizada (sessões antigas terminadas).`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
