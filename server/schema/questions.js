// The main questions the backend asks, as SQL for the new tables. The server can start from these; the tests prove the tables can
// answer them. "today" is the Cairo day, worked out by the caller.
"use strict";

/** Does a grant (or a package item) x open lesson l? The rules of _scopeCovers in Access.gs. */
const covers = x => `(
     ${x}.lesson_id = l.id
  or ${x}.scope = '*'
  or (${x}.scope like '%/*' and starts_with(l.path, left(${x}.scope, -1)))
  or (${x}.scope ~ '#(ch|t|y)[0-9]+$' and starts_with(l.path, split_part(${x}.scope, '#', 1) || '/')
      and split_part(${x}.scope, '#', 2) in ('ch' || l.chapter, 't' || l.term, case when l.subject = 'science' then 'y1' end)))`;

module.exports = {
  /** $1 student, $2 lesson path, $3 today -> the grants that open it. No row: closed (unless the lesson is not locked). */
  access: `
    select e.id, e.expires_on, e.source
    from entitlements e
    join lessons l on l.path = $2
    left join payments p on p.id = e.payment_id
    where e.student_id = $1
      and (e.expires_on is null or e.expires_on >= $3)
      and (p.id is null or p.status in ('approved', 'free'))
      and (${covers("e")}
           or (e.scope ~ '#p[0-9]+$' and starts_with(l.path, split_part(e.scope, '#', 1) || '/') and exists (
                 select 1 from package_items i where i.package_id = split_part(e.scope, '#p', 2)::int and ${covers("i")})))
    order by e.expires_on desc nulls first`,

  /** $1 lesson path -> is it locked? Never set: locked when a teacher has the subject. */
  locked: `
    select coalesce(l.locked, exists (select 1 from teacher_subjects t where t.subject = l.subject)) as locked
    from lessons l where l.path = $1`,

  /** $1 teacher -> his students: in his groups, or with access, a mark, homework or a payment in his subjects. */
  teacherStudents: `
    with mine as (select subject from teacher_subjects where teacher_id = $1),
    goals as (
      select student_id, lesson_id, scope from entitlements
      union all select student_id, lesson_id, null from quiz_access
      union all select student_id, lesson_id, null from quiz_results
      union all select student_id, lesson_id, null from submissions
      union all select student_id, lesson_id, scope from payments)
    select s.id, s.phone, s.display_name from students s
    where s.id in (select m.student_id from group_members m where m.teacher_key = $1)
       or s.id in (select g.student_id from goals g left join lessons l on l.id = g.lesson_id
                   where coalesce(l.subject, split_part(g.scope, '/', 1)) in (select subject from mine))
    order by s.id`,

  /** $1 group -> one row per member and lesson to do: attendance, watching, best quiz, homework, whether the parent was told. */
  groupFollowup: `
    select s.id as student_id, s.display_name, l.path as lesson, a.mode, coalesce(w.pct, 0) as watched,
           q.score, q.total, exists (select 1 from submissions h where h.student_id = s.id and h.lesson_id = l.id) as homework,
           exists (select 1 from parent_notifications n where n.student_id = s.id and n.ref = l.path) as parent_told
    from group_members m
    join students s on s.id = m.student_id
    join group_lessons gl on gl.group_id = m.group_id and gl.kind = 'review'
    join lessons l on l.id = gl.lesson_id
    left join lesson_attendance a on a.student_id = s.id and a.lesson_id = l.id
    left join watch_progress w on w.student_id = s.id and w.lesson_id = l.id
    left join lateral (select score, total from quiz_results r where r.student_id = s.id and r.lesson_id = l.id
                       order by score / nullif(total, 0) desc nulls last limit 1) q on true
    where m.group_id = $1
    order by s.id, gl.position`,

  /** $1 month '2026-11' (Cairo) -> money per subject. Approved payments only; "unpriced" ones have no amount. */
  revenue: `
    select coalesce(l.subject, split_part(p.scope, '/', 1)) as subject, count(*)::int as sales,
           coalesce(sum(p.amount), 0) as amount, (count(*) filter (where p.amount is null))::int as unpriced
    from payments p left join lessons l on l.id = p.lesson_id
    where p.status = 'approved'
      and to_char(coalesce(p.decided_at, p.created_at) at time zone 'Africa/Cairo', 'YYYY-MM') = $1
    group by 1 order by 1`
};
