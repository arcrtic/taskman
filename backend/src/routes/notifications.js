import { pool } from '../db.js';

export default async function notificationRoutes(app) {
  app.addHook('onRequest', app.authenticate);

  app.get('/', async request => {
    const { rows } = await pool.query(
      `SELECT n.id, n.message, n.created_at, r.read_at
       FROM notification_recipients r JOIN notifications n ON n.id = r.notification_id
       WHERE r.user_id = $1 ORDER BY n.id DESC`, [request.user.id]
    );
    return rows;
  });

  app.patch('/read', {
    schema: {
      body: {
        type: 'object', required: ['ids'],
        properties: { ids: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 1 } } }
      }
    }
  }, async (request, reply) => {
    await pool.query(
      'UPDATE notification_recipients SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND notification_id = ANY($2::int[])',
      [request.user.id, request.body.ids]
    );
    return reply.code(204).send();
  });

  app.get('/groups', { preHandler: app.requireAdmin }, async () => {
    const { rows } = await pool.query(
      "SELECT DISTINCT group_name FROM users WHERE is_active AND role = 'user' ORDER BY group_name"
    );
    return rows.map(row => row.group_name);
  });

  app.post('/', {
    preHandler: app.requireAdmin,
    schema: {
      body: {
        type: 'object', required: ['message'],
        properties: {
          message: { type: 'string', minLength: 1, maxLength: 500 },
          group: { type: 'string', pattern: '^(Personal|GRP [1-9][0-9]{0,3})$', nullable: true }
        }
      }
    }
  }, async (request, reply) => {
    const message = request.body.message.trim();
    if (!message) return reply.code(400).send({ message: 'Enter a notification message.' });
    const { rows: [result] } = await pool.query(
      `WITH recipients AS (
         SELECT id FROM users WHERE is_active AND role = 'user'
           AND ($2::text IS NULL OR group_name = $2)
       ), notification AS (
         INSERT INTO notifications (message)
         SELECT $1 WHERE EXISTS (SELECT 1 FROM recipients)
         RETURNING id
       ), delivered AS (
         INSERT INTO notification_recipients (notification_id, user_id)
         SELECT notification.id, recipients.id FROM notification CROSS JOIN recipients
         RETURNING user_id
       )
       SELECT count(*)::int AS recipients FROM delivered`, [message, request.body.group ?? null]
    );
    if (!result.recipients) return reply.code(400).send({ message: 'No active users match this audience.' });
    return reply.code(201).send(result);
  });
}
