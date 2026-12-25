-- Run against a disposable database with an authenticated fixture user.
begin;
create function pg_temp.reject_progress() returns trigger language plpgsql as $$
begin
  if current_setting('test.reject_progress',true)='yes' then
    raise exception 'Simulated progress failure' using errcode='P4001';
  end if;
  return new;
end $$;
create trigger reject_progress before update on followup_enrollments
  for each row execute function pg_temp.reject_progress();
do $test$
declare
  s uuid;
  e uuid;
  steps jsonb := '[{"channel":"sms","template":"Hi {{name}}","delay_minutes":0},
    {"channel":"sms","template":"disabled","is_active":false,"delay_minutes":1},
    {"channel":"email","template":"next","delay_minutes":30}]';
begin
  s := save_followup_sequence(null,'Regression','manual',steps);
  perform enroll_followup(s,auth.uid(),'Alice','fixture','a@example.invalid',now());
  select id into strict e from followup_enrollments where sequence_id=s;
  assert (select current_step=0 and next_step_at=now() from followup_enrollments where id=e);
  update followup_sequences set is_active=false where id=s;
  assert advance_followup(e,0)='skipped';
  assert (select status='active' from followup_enrollments where id=e);
  update followup_sequences set is_active=true where id=s;
  begin
    perform set_config('test.reject_progress','yes',true);
    perform advance_followup(e,0);
    raise exception 'Expected progress failure';
  exception when sqlstate 'P4001' then null;
  end;
  assert not exists (select from scheduled_messages where metadata->>'enrollment_id'=e::text);
  assert advance_followup(e,0)='advanced';
  assert advance_followup(e,0)='skipped';
  assert (select count(*)=1 from scheduled_messages where metadata->>'enrollment_id'=e::text and message_body='Hi Alice');
  assert (select next_step_at=now()+interval '30 minutes' from followup_enrollments where id=e);
  begin
    perform save_followup_sequence(s,'Changed','manual','[{"channel":"sms","delay_minutes":"bad"}]');
    raise exception 'Expected invalid delay';
  exception when invalid_text_representation then null;
  end;
  assert (select count(*)=3 from followup_sequence_steps where sequence_id=s);
  assert (select name='Regression' from followup_sequences where id=s);
  update followup_enrollments set next_step_at=now() where id=e;
  assert advance_followup(e,1)='completed';
  assert (select current_step=3 and status='completed' from followup_enrollments where id=e);
  assert advance_followup(e,3)='skipped';
  -- An appointment uses its end time even with an immediate first step.
  perform enroll_followup(s,auth.uid(),null,'fixture',null,now()+interval '1 day','appointment:test');
  select id into strict e from followup_enrollments where sequence_id=s and source_event='appointment:test';
  assert (select next_step_at=now()+interval '1 day' from followup_enrollments where id=e);
  assert advance_followup(e,0)='skipped';
  update followup_enrollments set next_step_at=now(),status='cancelled' where id=e;
  assert advance_followup(e,0)='skipped';

  s := save_followup_sequence(null,'Missed','missed_call','[{"channel":"sms","template":"Hi {{client_name}}","delay_minutes":0}]');
  assert enroll_followup(s,auth.uid(),null,'fixture',null,now(),'call:test',null,'{"call_id":"test"}')='immediate';
  begin
    perform enroll_followup(s,auth.uid(),null,'fixture',null,now(),'call:test');
    raise exception 'Expected duplicate event';
  exception when unique_violation then null;
  end;
  assert (select count(*)=1 from scheduled_messages where metadata->>'sequence_id'=s::text
    and metadata->>'call_id'='test' and message_body='Hi there' and recipient_phone='fixture');
  assert (select status='completed' from followup_enrollments where sequence_id=s);

  s := save_followup_sequence(null,'Retry','manual','[{"channel":"call","template":"","delay_minutes":0}]');
  perform enroll_followup(s,auth.uid(),null,'fixture',null);
  select id into strict e from followup_enrollments where sequence_id=s;
  assert advance_followup(e,0)='needs_call';
  assert (select current_step=0 from followup_enrollments where id=e);
  assert advance_followup(e,0,'{"agent_id":"test","from_number":"fixture"}')='completed';
  assert (select count(*)=1 from scheduled_messages where metadata->>'enrollment_id'=e::text
    and metadata->>'agent_id'='test' and channel='call');
end $test$;
rollback;
