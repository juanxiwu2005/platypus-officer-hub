-- Run manually after the pilot migration in the isolated Supabase test project.
-- Create two confirmed fictional accounts in Supabase Auth first.
-- Fill in its verified issuer and both Auth user UUIDs. Keep the filled file out of Git.
do $fixture$
declare
  issuer_value constant text := '';
  leader_subject constant uuid := null;
  member_subject constant uuid := null;
  first_school_id uuid;
  second_school_id uuid;
  photo_club_id uuid;
  robotics_club_id uuid;
  leader_id uuid;
  member_id uuid;
  leader_photo_membership_id uuid;
  photo_president_role_id uuid;
begin
  if issuer_value = '' or leader_subject is null or member_subject is null or leader_subject = member_subject then
    raise exception 'Supply the verified issuer and two distinct test Auth user UUIDs.';
  end if;

  if (select count(*) from auth.users where id in (leader_subject, member_subject) and email_confirmed_at is not null) <> 2 then
    raise exception 'Both confirmed test Auth accounts must exist in this project.';
  end if;

  insert into platypus_private.schools (name, slug) values ('Example Arts School', 'example-pilot-arts') returning id into first_school_id;
  insert into platypus_private.schools (name, slug) values ('Example Science School', 'example-pilot-science') returning id into second_school_id;
  insert into platypus_private.clubs (school_id, name, slug) values (first_school_id, 'Photography Club', 'pilot-photography') returning id into photo_club_id;
  insert into platypus_private.clubs (school_id, name, slug) values (second_school_id, 'Robotics Club', 'pilot-robotics') returning id into robotics_club_id;

  insert into platypus_private.users (display_name) values ('Example Lead') returning id into leader_id;
  insert into platypus_private.users (display_name) values ('Example Member') returning id into member_id;
  insert into platypus_private.identities (issuer, subject, user_id)
  values (issuer_value, leader_subject::text, leader_id), (issuer_value, member_subject::text, member_id);

  insert into platypus_private.memberships (club_id, user_id) values (photo_club_id, leader_id) returning id into leader_photo_membership_id;
  insert into platypus_private.memberships (club_id, user_id) values (photo_club_id, member_id), (robotics_club_id, leader_id);

  insert into platypus_private.club_roles (club_id, name, permission_key, work_function)
  values (photo_club_id, 'Photography President', 'president', 'leadership') returning id into photo_president_role_id;
  insert into platypus_private.role_terms (club_id, membership_id, role_id)
  values (photo_club_id, leader_photo_membership_id, photo_president_role_id);
end;
$fixture$;
