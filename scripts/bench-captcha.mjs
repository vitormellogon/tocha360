// Mede quanto tempo um computador demora a resolver o desafio ALTCHA.
// Uso: node scripts/bench-captcha.mjs [custo] [contador-máx]
import { createChallenge, solveChallenge, randomInt } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

const cost = Number(process.argv[2] || 1000);
const max = Number(process.argv[3] || 4000);
for (let i = 0; i < 3; i++) {
  const challenge = await createChallenge({
    algorithm: 'PBKDF2/SHA-256',
    cost,
    counter: randomInt(Math.floor(max / 2), max),
    deriveKey,
    hmacSignatureSecret: 'a',
    hmacKeySignatureSecret: 'b',
  });
  const t = Date.now();
  await solveChallenge({ challenge, deriveKey });
  console.log(`custo ${cost}, contador ≤ ${max}: ${Date.now() - t} ms (1 núcleo)`);
}
