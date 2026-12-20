-- The editor, enrollment and worker serialize against the same sequence row.
create or replace function public.save_followup_sequence(
  p_id uuid, p_name text, p_trigger text, p_steps jsonb
) returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or nullif(trim(p_name),'') is null or coalesce(jsonb_array_length(p_steps),0)=0 then
    raise exception 'A name and steps are required';
  end if;
  if p_id is null then
    insert into followup_sequences(user_id,name,trigger_event) values(auth.uid(),p_name,p_trigger)
      returning id into p_id;
  else
    update followup_sequences set name=p_name,trigger_event=p_trigger,updated_at=now()
      where id=p_id and user_id=auth.uid();
    if not found then raise exception 'Sequence unavailable'; end if;
    delete from followup_sequence_steps where sequence_id=p_id;
  end if;
  insert into followup_sequence_steps(sequence_id,step_order,channel,delay_minutes,template,subject,is_active)
    select p_id,ord,item->>'channel',(item->>'delay_minutes')::integer,item->>'template',
      coalesce(item->>'subject',''),coalesce((item->>'is_active')::boolean,true)
    from jsonb_array_elements(p_steps) with ordinality as t(item,ord);
  return p_id;
end $$;

-- One commit for the queue entry and cursor. A retry with the old cursor is a no-op.
create or replace function public.advance_followup(
  p_id uuid, p_cursor integer, p_call jsonb default null, p_metadata jsonb default '{}'
) returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  e followup_enrollments%rowtype;
  st followup_sequence_steps%rowtype;
  delay integer;
  who text;
  phone text;
  email text;
begin
  perform 1 from followup_sequences s join followup_enrollments f on f.sequence_id=s.id
    where f.id=p_id and f.user_id=s.user_id and s.is_active for share of s;
  if not found then return 'skipped'; end if;
  select * into e from followup_enrollments where id=p_id and status='active'
    and current_step=p_cursor and next_step_at<=now() for update;
  if not found then return 'skipped'; end if;

  select * into st from followup_sequence_steps where sequence_id=e.sequence_id
    and is_active and step_order>p_cursor order by step_order limit 1;
  if found then
    who := coalesce(nullif(e.contact_name,''),'there');
    if st.channel in ('sms','call') then phone := nullif(e.contact_phone,'');
    elsif st.channel='email' then email := nullif(e.contact_email,'');
    else raise exception 'Unsupported follow-up channel';
    end if;
    if st.channel='call' and phone is not null and
      (p_call->>'agent_id' is null or p_call->>'from_number' is null) then
      return 'needs_call';
    end if;
    -- Preserve skip-and-advance for a channel without a recipient.
    if phone is not null or email is not null then
      insert into scheduled_messages(user_id,type,channel,message_body,scheduled_for,status,
        recipient_phone,recipient_email,subject,metadata)
      values(e.user_id,'followup',st.channel,
        replace(replace(st.template,'{{client_name}}',who),'{{name}}',who),now(),'scheduled',
        phone,email,case when email is not null then
          replace(replace(coalesce(nullif(st.subject,''),'Follow up'),'{{client_name}}',who),'{{name}}',who) end,
        p_metadata || (case when st.channel='call' then p_call else '{}'::jsonb end) ||
          jsonb_build_object('enrollment_id',e.id,'sequence_id',e.sequence_id,'sequence_step_order',st.step_order));
    end if;
    select delay_minutes into delay from followup_sequence_steps where sequence_id=e.sequence_id
      and is_active and step_order>st.step_order order by step_order limit 1;
    e.current_step := st.step_order;
  end if;
  update followup_enrollments set current_step=e.current_step,
    next_step_at=now()+make_interval(mins=>delay),
    status=case when delay is null then 'completed' else 'active' end,
    completed_at=case when delay is null then now() end where id=e.id;
  if not found then raise exception 'Progress update failed'; end if;
  return case when delay is null then 'completed' else 'advanced' end;
end $$;

alter table public.followup_enrollments add column if not exists source_event text;
create unique index if not exists followup_source_once on public.followup_enrollments(sequence_id,source_event)
  where source_event is not null;

create or replace function public.enroll_followup(
  p_sequence uuid, p_user uuid, p_name text, p_phone text, p_email text,
  p_start timestamptz default now(), p_event text default null, p_lead uuid default null,
  p_metadata jsonb default '{}'
) returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  st followup_sequence_steps%rowtype;
  eid uuid;
begin
  perform 1 from followup_sequences where id=p_sequence and user_id=p_user and is_active for share;
  if not found then raise exception 'Sequence unavailable or paused'; end if;
  select * into strict st from followup_sequence_steps where sequence_id=p_sequence
    and is_active order by step_order limit 1;
  insert into followup_enrollments(sequence_id,user_id,contact_name,contact_phone,contact_email,
    current_step,status,next_step_at,source_event,lead_id)
  values(p_sequence,p_user,p_name,p_phone,p_email,0,'active',
    p_start+make_interval(mins=>st.delay_minutes),p_event,p_lead)
  returning id into eid;
  if p_event like 'call:%' and st.channel='sms' and st.delay_minutes=0 and p_phone is not null then
    perform advance_followup(eid,0,null,p_metadata);
    return 'immediate';
  end if;
  return 'enrolled';
end $$;

revoke all on function public.advance_followup(uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.advance_followup(uuid,integer,jsonb,jsonb) to service_role;
revoke all on function public.save_followup_sequence(uuid,text,text,jsonb) from public, anon;
grant execute on function public.save_followup_sequence(uuid,text,text,jsonb) to authenticated;
revoke all on function public.enroll_followup(uuid,uuid,text,text,text,timestamptz,text,uuid,jsonb) from public, anon;
grant execute on function public.enroll_followup(uuid,uuid,text,text,text,timestamptz,text,uuid,jsonb) to authenticated, service_role;
