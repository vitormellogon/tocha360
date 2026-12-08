# Instalação do TOCHA 360° em praiadatocha.pt

Guia para quem gere o domínio e o site praiadatocha.pt. No fim, a aplicação fica disponível em dois endereços que mostram a mesma app e partilham os mesmos dados:

- **https://tocha360.praiadatocha.pt**: endereço principal.
- **https://praiadatocha.pt/tocha360**: o site atual encaminha este caminho para a app.

```
                         ┌─────────────────────────────┐
praiadatocha.pt/tocha360 │ CloudFront (site atual)     │
──────────────────────▶  │  comportamento /tocha360*   │──┐
                         └─────────────────────────────┘  │ HTTPS
tocha360.praiadatocha.pt                                  ▼
──────────────────────────────────────────▶  Servidor UE: Caddy (HTTPS) → app Node.js + SQLite
```

## 1. Servidor (≈ 5 €/mês, na UE)

Qualquer servidor Linux pequeno com Docker serve, com 1 vCPU e 1 GB de RAM. Exemplos: AWS Lightsail em Frankfurt ou Irlanda (fica na mesma conta AWS do site), Hetzner ou OVH.

```bash
git clone <repositório> tocha360 && cd tocha360
cp .env.example .env
openssl rand -hex 32          # copiar o resultado para CDN_SECRET no .env
nano .env                     # rever PUBLIC_URL, SMTP, emails
docker compose up -d --build
docker compose exec app node scripts/create-admin.js amptocha "AMPT"
```

No firewall do servidor, abra apenas as portas 80 e 443.

## 2. DNS (Route 53)

Na zona `praiadatocha.pt`, crie um registo:

| Nome | Tipo | Valor |
|---|---|---|
| `tocha360` | A | IP público do servidor |

Depois de o DNS propagar, o Caddy obtém sozinho o certificado HTTPS. Confirme que **https://tocha360.praiadatocha.pt** abre.

## 3. `praiadatocha.pt/tocha360` (CloudFront)

Na distribuição CloudFront do site atual:

1. **Origins → Create origin**
   - Origin domain: `tocha360.praiadatocha.pt`
   - Protocol: HTTPS only
   - Add custom header: `X-Origin-Verify` com o mesmo valor de `CDN_SECRET` no `.env`
2. **Behaviors → Create behavior**
   - Path pattern: `/tocha360*`
   - Origin: a origem criada no passo 1
   - Viewer protocol policy: Redirect HTTP to HTTPS
   - Allowed HTTP methods: GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE
   - Cache policy: **CachingDisabled**
   - Origin request policy: **AllViewerExceptHostHeader**
   - Em *Origin request policy*, inclua também o cabeçalho `CloudFront-Viewer-Address`. Pode ser numa política própria baseada na anterior. A app usa-o para saber o IP real de cada visitante e aplicar os limites anti-spam por pessoa.
3. Confirme que o novo comportamento fica **acima** do comportamento por omissão (`*`).

A app já está preparada para este caminho:
- `/tocha360` redireciona para `/tocha360/`;
- todos os endereços internos são relativos;
- o cookie de sessão fica limitado a `/tocha360`.

**Alternativa mais simples:** em vez dos passos acima, uma *CloudFront Function* que redireciona `/tocha360` para `https://tocha360.praiadatocha.pt/`. Nesse caso a barra de endereço mostra o subdomínio.

## 4. Email

Para a app enviar emails às entidades, preencha `SMTP_*` no `.env`. Pode usar o email do domínio ou um fornecedor europeu.

Configure SPF e DKIM para `praiadatocha.pt`, senão os emails vão para o spam.

Sem SMTP, os emails não saem: ficam guardados em `data/outbox/`.

## 5. Cópias de segurança

Agende no `crontab` do servidor:

```
30 3 * * * cd /caminho/tocha360 && docker compose exec -T app node scripts/backup.js
```

E copie `data/backups/` para fora do servidor, por exemplo para um bucket S3 na UE.

## 6. Atualizar a app

Cada commit no ramo `main` é publicado automaticamente pelo GitHub Actions (`.github/workflows/deploy.yml`):

1. constrói a imagem e confirma que a app arranca;
2. copia o código para `/opt/tocha360` no servidor, sem tocar em `data/` nem no `.env`;
3. reconstrói e reinicia a app. Se a versão nova não responder, volta à anterior e o workflow falha (o GitHub avisa por email).

O workflow não guarda chaves no GitHub. Entra na AWS por OIDC com o papel `tocha360-github-deploy`, que só aceita o ramo `main` deste repositório, e pede ao Lightsail um certificado SSH válido por poucos minutos. Trabalho ainda não pronto deve ir para outro ramo.

Para voltar à versão anterior à mão, no servidor:

```bash
cd /opt/tocha360
docker tag tocha360-app:previous tocha360-app:latest && docker compose up -d --no-build app
```

Os dados (`data/`) mantêm-se entre atualizações.

## Verificação final

- [ ] https://tocha360.praiadatocha.pt abre e mostra o mapa.
- [ ] https://praiadatocha.pt/tocha360 abre a mesma app.
- [ ] Reportar um problema de teste funciona e aparece em "Por aprovar" na área AMPT (`/admin`).
- [ ] O login na área AMPT funciona nos dois endereços.
- [ ] Um email de teste chega a uma caixa da AMPT.
