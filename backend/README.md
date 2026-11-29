# Backend - Node.js + Fastify

## Run locally
1. Set up the database first (see database/README.md).
2. Copy .env.example to .env and fill in your own values.
3. npm install
4. npm run dev -> http://localhost:5000/api/health

## API
POST   /api/auth/register      { name, email, password }
POST   /api/auth/login         { email, password } -> { token, user }
GET    /api/tasks              my tasks
POST   /api/tasks              create task
PUT    /api/tasks/:id          edit task (all fields)
PATCH  /api/tasks/:id          edit only changed fields
DELETE /api/tasks/:id          delete task
GET    /api/admin/users        all users (admin)
GET    /api/admin/tasks        all tasks (admin)
GET    /api/admin/stats        task statistics (admin)
PATCH  /api/admin/users/:id    { name } or { is_active } (admin)

## Group notifications and AI task creation

Existing databases need the additive `database/migrations/002_group_notifications.sql` migration before running this version. It assigns existing accounts to GRP 10. On a fresh database, `database/schema.sql` already includes the group and notification tables.

Set `GEMINI_API_KEY` and `GROQ_API_KEY` in your ignored `backend/.env` for local development. For the personal hosted service, configure the same variables privately in its environment. `GEMINI_MODEL` and `GROQ_MODEL` can override the defaults shown in `.env.example`.

Create with AI sends the same prompt to both providers in parallel, records each response time on the server, and fills the editor only after the user chooses a draft. The user reviews and saves the task using the normal task form.
