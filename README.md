# PedroMovieList

Aplicação web pessoal para gerenciar listas privadas de filmes com notas do **TMDB**, **IMDb**, **Metacritic** e **Rotten Tomatoes (Tomatometer)**, classificação indicativa brasileira e consulta de onde assistir no Brasil.

- **Produção**: [pedromovielist.vercel.app](https://pedromovielist.vercel.app)

---

## Funcionalidades

- **Acesso privado por usuário**: autenticação exclusiva com Google OAuth via **Better Auth** (cada usuário gerencia sua própria lista).
- **Status personalizados**:
  - `🍿 Por assistir`
  - `⬇️ Por obter`
  - `🔁 Assistiria novamente`
  - `✅ Assistido`
- **Busca e adição via TMDB**: modal de pesquisa no TMDB que já indica se o filme está na lista e qual é o seu status atual.
- **Cache local e atualização sob demanda**: metadados e notas ficam armazenados no banco (`movie`) e podem ser atualizados a qualquer momento por filme (`refreshMovie`).
- **Onde assistir (BR)**: consulta aos provedores de streaming/aluguel/compra no Brasil via `/api/tmdb/providers/[id]`.
- **Filtros, busca e ordenação**:
  - Busca por título e título original (com normalização de acentos).
  - Filtro por status e paginação na URL.
  - 11 critérios de ordenação (`status`, `created_at`, `updated_at`, `title`, `year`, `age_rating`, `tmdb_rating`, `imdb_rating`, `metascore`, `tomatometer`, `runtime`) em ordem crescente ou decrescente.

### Atalhos de teclado

| Atalho                        | Ação                                  |
| ----------------------------- | ------------------------------------- |
| `/` ou `Ctrl + K` / `Cmd + K` | Focar o campo de busca na lista       |
| `Enter`                       | Executar a busca (com o campo focado) |
| `A`                           | Abrir o modal "Adicionar filmes"      |
| `Esc`                         | Fechar modais ou limpar a busca       |
| `?`                           | Abrir ou fechar a tabela de atalhos   |

---

## Stack

- **Framework**: Svelte 5 (runes), SvelteKit 3 (`@sveltejs/adapter-vercel`), TypeScript, Vite 8
- **Estilização**: Tailwind CSS v4 (`@tailwindcss/forms`, `@tailwindcss/typography`)
- **Banco de dados e ORM**: Drizzle ORM + libSQL / Turso (`@libsql/client`)
- **Autenticação**: Better Auth (Google OAuth + Drizzle SQLite adapter)
- **APIs externas**: TMDB API (obrigatória) e OMDb API (opcional, para notas IMDb, Metacritic e Tomatometer)
- **Gerenciador de pacotes**: `pnpm`

---

## Estrutura do projeto

```text
├── drizzle.config.ts               # Configuração do Drizzle Kit (dialeto Turso / libSQL)
└── src/
    ├── env.ts                      # Schema tipado de variáveis de ambiente (@sveltejs/kit/env)
    ├── hooks.server.ts             # Sessão Better Auth e proteção de rotas/APIs
    ├── lib/
    │   ├── movie-format.ts         # Formatação, normalização de busca e opções de ordenação
    │   ├── statuses.ts             # Definição dos 4 status padrão
    │   ├── components/             # Modais, Header, FilterBar, MovieCard e Pagination
    │   └── server/
    │       ├── auth.ts             # Instância Better Auth (Google OAuth + cookies SvelteKit)
    │       ├── movies.ts           # Listagem, filtros, ordenação e cache de filmes
    │       ├── omdb.ts             # Cliente OMDb
    │       ├── tmdb.ts             # Cliente TMDB (busca, detalhes, classificação e provedores)
    │       └── db/
    │           ├── auth.schema.ts  # Tabelas do Better Auth (user, session, account, verification)
    │           ├── schema.ts       # Tabelas da aplicação (status, movie, user_movie)
    │           ├── seed.ts         # Seed idempotente dos status padrão
    │           └── index.ts        # Conexão libSQL + Drizzle
    └── routes/
        ├── +page.svelte            # Lista principal de filmes
        ├── +page.server.ts         # Load + actions (addMovie, updateStatus, removeMovie, refreshMovie, signOut)
        ├── login/                  # Página e action de login com Google
        └── api/tmdb/
            ├── search/             # GET /api/tmdb/search?q=...
            └── providers/[id]/     # GET /api/tmdb/providers/[id] (região BR)
```

---

## Desenvolvimento local

### Pré-requisitos

- **Node.js 24+** e **pnpm**
- Credenciais OAuth do Google Cloud Console
- Chave da API do **TMDB** (Token de leitura v4 Bearer ou API key v3)
- _(Opcional)_ Chave da API do **OMDb** para notas de IMDb, Metacritic e Rotten Tomatoes

### Passo a passo

1. Instale as dependências:

   ```sh
   pnpm install
   ```

2. Crie o arquivo `.env` a partir do modelo:

   ```sh
   cp .env.example .env
   ```

3. Preencha as variáveis no `.env` (para uso local com SQLite, mantenha `DATABASE_URL="file:local.db"`).

4. Crie as tabelas no banco local:

   ```sh
   pnpm db:push
   ```

5. Inicie o servidor de desenvolvimento:

   ```sh
   pnpm dev
   ```

### Variáveis de ambiente

Definidas e validadas em `src/env.ts`:

| Variável               | Obrigatória | Descrição                                                                                                                                                                           |
| ---------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | Condicional | String de conexão do banco (`file:local.db` ou `libsql://...turso.io`). Tem prioridade sobre `TURSO_DATABASE_URL`.                                                                  |
| `DATABASE_AUTH_TOKEN`  | Condicional | Token do Turso remoto quando usando `DATABASE_URL` remoto (opcional para `file:local.db`).                                                                                          |
| `TURSO_DATABASE_URL`   | Condicional | URL do banco Turso injetada pela integração do Vercel Marketplace (fallback quando `DATABASE_URL` não está definida).                                                               |
| `TURSO_AUTH_TOKEN`     | Condicional | Token do banco Turso injetado pelo Vercel Marketplace (usado junto com `TURSO_DATABASE_URL`).                                                                                       |
| `ORIGIN`               | Recomendada | URL base da aplicação (ex.: `http://localhost:5173` ou `https://pedromovielist.vercel.app`). Em deploy na Vercel, faz fallback para `VERCEL_PROJECT_PRODUCTION_URL` e `VERCEL_URL`. |
| `BETTER_AUTH_SECRET`   | Sim         | Segredo para assinatura de sessão/tokens (use 32+ caracteres aleatórios em produção).                                                                                               |
| `GOOGLE_CLIENT_ID`     | Sim         | Client ID do cliente OAuth Google.                                                                                                                                                  |
| `GOOGLE_CLIENT_SECRET` | Sim         | Client Secret do cliente OAuth Google.                                                                                                                                              |
| `TMDB_API_KEY`         | Sim         | Token de leitura v4 (Bearer) ou chave v3 do TMDB.                                                                                                                                   |
| `OMDB_API_KEY`         | Não         | Chave da OMDb API (até 1.000 req/dia no plano gratuito).                                                                                                                            |

### URIs de callback no Google Cloud Console

No cliente OAuth Web do Google Cloud Console, cadastre as **URIs de redirecionamento autorizados**:

- Local: `http://localhost:5173/api/auth/callback/google`
- Produção: `https://pedromovielist.vercel.app/api/auth/callback/google`

---

## Scripts disponíveis

| Script             | Comando                                                                                         | Descrição                                         |
| ------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `pnpm dev`         | `vite dev`                                                                                      | Servidor de desenvolvimento                       |
| `pnpm build`       | `vite build`                                                                                    | Build de produção com `@sveltejs/adapter-vercel`  |
| `pnpm preview`     | `vite preview`                                                                                  | Pré-visualização do build de produção             |
| `pnpm check`       | `svelte-kit sync && svelte-check --tsconfig ./tsconfig.json`                                    | Verificação de tipos TypeScript e Svelte          |
| `pnpm check:watch` | `svelte-kit sync && svelte-check --tsconfig ./tsconfig.json --watch`                            | Verificação contínua em modo watch                |
| `pnpm lint`        | `prettier --check . && eslint .`                                                                | Validação de formatação e lint                    |
| `pnpm format`      | `prettier --write .`                                                                            | Formatação automática com Prettier                |
| `pnpm db:push`     | `drizzle-kit push`                                                                              | Aplica o schema Drizzle diretamente no banco      |
| `pnpm db:generate` | `drizzle-kit generate`                                                                          | Gera arquivos de migração SQL                     |
| `pnpm db:migrate`  | `drizzle-kit migrate`                                                                           | Executa migrações pendentes                       |
| `pnpm db:studio`   | `drizzle-kit studio`                                                                            | Abre o Drizzle Studio                             |
| `pnpm auth:schema` | `auth generate --config src/lib/server/auth.ts --output src/lib/server/db/auth.schema.ts --yes` | Regenera `auth.schema.ts` pelo CLI do Better Auth |
| `pnpm sync:plan`   | `node scripts/sync-movies.ts plan`                                                              | Gera um TSV de diferenças entre pastas e o site   |
| `pnpm sync:apply`  | `node scripts/sync-movies.ts apply`                                                             | Aplica um plano TSV revisado no banco             |

---

## Sincronização com pastas locais (`plan` / `apply`)

O script `scripts/sync-movies.ts` compara pastas locais de filmes com a sua lista no banco (produção Turso por padrão via `vercel env pull`, ou banco local com `--local`) e gera um `.tsv` revisável antes de qualquer alteração.

1. **Gerar o plano (`plan`)**:

   ```sh
   pnpm sync:plan "E:/" "D:/Films" --out=sync-plan.tsv
   ```

   - O scanner é recursivo com poda inteligente: entra em pastas de status/coleção (`por ver`, `veria de novo`, `vistos`, `família`), identifica pastas de filme (`YYYY; Título Original; Título PT`) ou pastas soltas com arquivo de vídeo e **para** de descer (ignorando subpastas como `Subs`, `Subtitles`, `Legenda`, `CRÉDITOS`, `Other`, `screenshots`, etc.).
   - Séries/animes (ex.: `Season 01`, múltiplos episódios) e pastas sem vídeo são marcados como `NAO_FILME` (`IGNORAR`) ou omitidos.
   - Opções úteis: `--status=<1|2|3|4>`, `--no-recursive`, `--no-check-missing`, `--local`, `--user=<email-ou-id>`.

2. **Revisar o TSV e simular (`--dry-run`)**:

   Ajuste a coluna `acao` (`ADICIONAR`, `ATUALIZAR_STATUS`, `REMOVER`, `MANTER_SITE`, `IGNORAR`) e `status_proposto_id` (`1`, `2`, `3`, `4`) conforme desejar e simule antes de gravar:

   ```sh
   pnpm sync:apply sync-plan.tsv --dry-run
   ```

3. **Aplicar (`apply`)**:

   ```sh
   pnpm sync:apply sync-plan.tsv
   ```

---

## Deploy (Vercel + Turso)

1. **Banco de dados (Turso Marketplace)**:
   - A integração do Turso na Vercel injeta `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` automaticamente nos ambientes configurados.
   - Localmente, `DATABASE_URL="file:local.db"` no `.env` tem precedência sobre `TURSO_DATABASE_URL`, permitindo trabalhar com SQLite local sem risco de sobrescrever o banco remoto.
   - Para aplicar o schema no Turso remoto, execute `drizzle-kit push` com `DATABASE_URL` e `DATABASE_AUTH_TOKEN` apontando para o banco Turso.
2. **Variáveis de ambiente na Vercel**:
   - Além de `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`, configure `ORIGIN`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TMDB_API_KEY` e _(opcional)_ `OMDB_API_KEY`.
3. **Publicação**:
   - Pushes na branch `main` disparam deploy automático na Vercel (ou execute `vercel deploy --prod`).

## #todo

- ler os filmes que estão nos hds, e atualizar minha lista (mostrar antes o que vai atualizar)
