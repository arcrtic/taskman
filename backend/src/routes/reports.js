import { pool } from '../db.js';

export const rangeSchema = {
  type: 'object', required: ['start','end','zone'],
  properties: {
    start: {type:'string', format:'date'}, end: {type:'string', format:'date'},
    zone: {type:'string', minLength:1, maxLength:100}
  }
};

export async function taskReport(userId, {start,end,zone}) {
  if (start > end) throw Object.assign(new Error('Choose an end date on or after the start date.'), {statusCode:400});
  try { new Intl.DateTimeFormat('en', {timeZone:zone}); }
  catch { throw Object.assign(new Error('Unknown time zone.'), {statusCode:400}); }
  const {rows:[result]} = await pool.query(`
    WITH finished AS (
      SELECT DISTINCT ON (task_id) task_id AS id,title,due_date,occurred_at AS completed_at,
        (occurred_at AT TIME ZONE $4)::date <= due_date AS on_time
      FROM task_activity WHERE user_id=$1 AND event='completed'
        AND occurred_at >= ($2::date::timestamp AT TIME ZONE $4)
        AND occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
      ORDER BY task_id,occurred_at DESC,task_activity.id DESC
    ), overdue AS (
      SELECT id,title,due_date FROM tasks WHERE user_id=$1 AND status='pending'
        AND due_date < (now() AT TIME ZONE $4)::date
    )
    SELECT id,name,now() AS generated_at,
      (SELECT count(*)::int FROM finished) AS completed_count,
      (SELECT count(on_time)::int FROM finished) AS with_deadlines,
      (SELECT count(*)::int FROM finished WHERE on_time) AS on_time,
      (SELECT count(*)::int FROM overdue) AS overdue_count,
      COALESCE((SELECT json_agg(f ORDER BY completed_at DESC,id) FROM finished f),'[]') AS completed,
      COALESCE((SELECT json_agg(o ORDER BY due_date,id) FROM overdue o),'[]') AS overdue
    FROM users WHERE id=$1`,[userId,start,end,zone]);
  if (!result) throw Object.assign(new Error('User not found.'),{statusCode:404});
  const {id,name,...stats}=result;
  return {user:{id,name},start,end,zone,...stats};
}

export default async function reportRoutes(app) {
  app.get('/', {onRequest:app.authenticate, schema:{querystring:{
    ...rangeSchema, properties:{...rangeSchema.properties,userId:{type:'integer',minimum:1}}
  }}}, async (request,reply) => {
    const {userId=request.user.id}=request.query;
    const {role,permissions,portal}=request.user;
    if (userId!==request.user.id && role!=='admin' &&
        !(portal==='admin' && permissions?.includes('view_tasks') && permissions.includes('view_users'))) {
      return reply.code(403).send({message:'User and task access are required.'});
    }
    return taskReport(userId,request.query);
  });
}
