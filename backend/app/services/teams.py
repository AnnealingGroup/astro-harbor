"""Competition team management: creation, invite-code join, teammate binding, and shared scoring lookup."""

from __future__ import annotations

import secrets
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.db.models import Team, TeamMember, TeamRegistration, User, utcnow

TEAM_TRACK_LABELS_ZH: dict[str, str] = {
    "starter_tasks": "新手任务",
    "ask_question": "发现广场 · 提出新问题",
    "improve_solution": "发现广场 · 解法改进与反例求真",
}

TEAM_STARTER_LABELS_ZH: dict[str, str] = {
    "exoplanet": "寻找另一个地球",
    "blackhole": "巨兽迷踪",
}

DEFAULT_MAX_TEAM_MEMBERS = 5
_INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def generate_invite_code() -> str:
    body = "".join(secrets.choice(_INVITE_ALPHABET) for _ in range(6))
    return f"GAIA-{body}"


async def _allocate_unique_invite_code(session: AsyncSession) -> str:
    for _ in range(12):
        code = generate_invite_code()
        exists = await session.scalar(select(Team.id).where(Team.invite_code == code))
        if exists is None:
            return code
    return f"GAIA-{secrets.token_hex(4).upper()}"


async def resolve_user_by_identifier(session: AsyncSession, identifier: str) -> User | None:
    clean = identifier.strip()
    if not clean:
        return None
    handle_cand = clean.lstrip("@").strip()
    stmt = select(User).where(
        or_(
            func.lower(User.handle) == handle_cand.lower(),
            func.lower(User.email) == clean.lower(),
        )
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def serialize_team(
    session: AsyncSession,
    team: Team,
    *,
    viewer_user_id: int | None = None,
    include_invite_code: bool = True,
) -> dict[str, Any]:
    rows = (
        await session.execute(
            select(TeamMember, User)
            .join(User, User.id == TeamMember.user_id)
            .where(TeamMember.team_id == team.id)
            .order_by(TeamMember.joined_at, TeamMember.id)
        )
    ).all()

    members: list[dict[str, Any]] = []
    my_role: str | None = None
    for tm, u in rows:
        if viewer_user_id is not None and tm.user_id == viewer_user_id:
            my_role = tm.role
        members.append(
            {
                "user_id": u.id,
                "handle": u.handle,
                "display_name": u.display_name,
                "email": u.email,
                "role": tm.role,
                "joined_at": tm.joined_at.isoformat() if tm.joined_at else None,
            }
        )

    # Sort captain first
    members.sort(key=lambda m: (0 if m["role"] == "captain" else 1, m["joined_at"] or ""))
    tracks = list(team.selected_tracks_json or [])
    starter = team.starter_task_choice or ""

    return {
        "id": team.id,
        "name": team.name,
        "team_name": team.name,
        "invite_code": team.invite_code if include_invite_code else None,
        "captain_user_id": team.captain_user_id,
        "affiliation": team.affiliation or "",
        "selected_tracks": tracks,
        "selected_track_labels_zh": [TEAM_TRACK_LABELS_ZH.get(k, k) for k in tracks],
        "starter_task_choice": starter,
        "starter_task_label_zh": TEAM_STARTER_LABELS_ZH.get(starter, ""),
        "members_note": team.members_note or "",
        "max_members": int(team.max_members or DEFAULT_MAX_TEAM_MEMBERS),
        "member_count": len(members),
        "members": members,
        "my_role": my_role,
        "status": team.status or "active",
        "created_at": team.created_at.isoformat() if team.created_at else None,
        "updated_at": team.updated_at.isoformat() if team.updated_at else None,
    }


def team_to_legacy_registration_dict(team_dict: dict[str, Any], *, user_id: int) -> dict[str, Any]:
    """Provide backwards-compatible TeamRegistration shape derived from formal Team."""
    member_labels = [f"@{m['handle']}" for m in team_dict.get("members", [])]
    note = str(team_dict.get("members_note") or "").strip()
    members_text = note or ", ".join(member_labels)
    return {
        "id": team_dict["id"],
        "team_id": team_dict["id"],
        "user_id": user_id,
        "team_name": team_dict["name"],
        "invite_code": team_dict.get("invite_code"),
        "my_role": team_dict.get("my_role"),
        "member_count": team_dict.get("member_count", 1),
        "members_list": team_dict.get("members", []),
        "affiliation": team_dict.get("affiliation", ""),
        "members": members_text,
        "selected_tracks": team_dict.get("selected_tracks", []),
        "selected_track_labels_zh": team_dict.get("selected_track_labels_zh", []),
        "starter_task_choice": team_dict.get("starter_task_choice", ""),
        "starter_task_label_zh": team_dict.get("starter_task_label_zh", ""),
        "agreed_terms": True,
        "status": "submitted",
        "status_label_zh": "已提交报名",
        "created_at": team_dict.get("created_at"),
        "updated_at": team_dict.get("updated_at"),
    }


async def ensure_team_backfilled_for_user(session: AsyncSession, user_id: int) -> Team | None:
    """Return user's Team, automatically upgrading any legacy TeamRegistration into Team + captain TeamMember."""
    tm = await session.scalar(select(TeamMember).where(TeamMember.user_id == user_id))
    if tm is not None:
        return await session.get(Team, tm.team_id)

    legacy = await session.scalar(select(TeamRegistration).where(TeamRegistration.user_id == user_id))
    if legacy is None:
        return None

    now = utcnow()
    code = await _allocate_unique_invite_code(session)
    team = Team(
        name=legacy.team_name.strip(),
        invite_code=code,
        captain_user_id=user_id,
        affiliation=(legacy.affiliation or "").strip(),
        selected_tracks_json=list(legacy.selected_tracks_json or []),
        starter_task_choice=(legacy.starter_task_choice or "").strip(),
        members_note=(legacy.members or "").strip(),
        max_members=DEFAULT_MAX_TEAM_MEMBERS,
        status="active",
        created_at=legacy.created_at or now,
        updated_at=legacy.updated_at or now,
    )
    session.add(team)
    await session.flush()
    session.add(TeamMember(team_id=team.id, user_id=user_id, role="captain", joined_at=legacy.created_at or now))
    await session.commit()
    await session.refresh(team)
    return team


async def get_user_team_context(session: AsyncSession, user_id: int) -> dict[str, Any] | None:
    team = await ensure_team_backfilled_for_user(session, user_id)
    if team is None:
        return None
    return await serialize_team(session, team, viewer_user_id=user_id, include_invite_code=True)


async def get_team_map_for_users(session: AsyncSession) -> dict[int, dict[str, Any]]:
    """Fast O(1) lookup map `{user_id: team_summary}` for leaderboard shared-score aggregation."""
    teams = (await session.execute(select(Team))).scalars().all()
    team_by_id = {t.id: t for t in teams}
    member_rows = (
        await session.execute(
            select(TeamMember, User.handle, User.display_name).join(User, User.id == TeamMember.user_id)
        )
    ).all()

    members_by_team: dict[int, list[dict[str, Any]]] = {}
    for tm, handle, display_name in member_rows:
        members_by_team.setdefault(tm.team_id, []).append(
            {
                "user_id": tm.user_id,
                "handle": handle,
                "display_name": display_name,
                "role": tm.role,
            }
        )

    result: dict[int, dict[str, Any]] = {}
    for tm, _, _ in member_rows:
        t = team_by_id.get(tm.team_id)
        if t is None:
            continue
        mems = members_by_team.get(t.id, [])
        result[tm.user_id] = {
            "team_id": t.id,
            "team_name": t.name,
            "affiliation": t.affiliation or "",
            "captain_user_id": t.captain_user_id,
            "member_count": len(mems),
            "member_handles": [m["handle"] for m in mems],
            "role": tm.role,
        }

    # Include any unmigrated legacy TeamRegistrations so their team_name also displays cleanly
    legacy_rows = (await session.execute(select(TeamRegistration))).scalars().all()
    for reg in legacy_rows:
        if reg.user_id not in result:
            result[reg.user_id] = {
                "team_id": -int(reg.id),  # negative synthetic id for unmigrated legacy solo reg
                "team_name": reg.team_name,
                "affiliation": reg.affiliation or "",
                "captain_user_id": reg.user_id,
                "member_count": 1,
                "member_handles": [],
                "role": "captain",
            }
    return result


async def upsert_captain_team(
    session: AsyncSession,
    captain: User,
    *,
    team_name: str,
    affiliation: str,
    members_note: str,
    selected_tracks: list[str],
    starter_task_choice: str,
    member_identifiers: list[str] | None = None,
) -> tuple[Team, dict[str, list[str]]]:
    """Create or update a captain's formal Team and optionally bind listed teammate accounts."""
    existing_tm = await session.scalar(select(TeamMember).where(TeamMember.user_id == captain.id))
    now = utcnow()
    if existing_tm is not None:
        if existing_tm.role != "captain":
            raise HTTPException(
                status_code=403,
                detail="你当前已作为队员加入其他队伍，仅队长可修改队伍报名信息；如需新建队伍请先退出当前队伍。",
            )
        team = await session.get(Team, existing_tm.team_id)
        if team is None:
            raise HTTPException(status_code=404, detail="队伍不存在")
        team.name = team_name.strip()
        team.affiliation = affiliation.strip()
        team.members_note = members_note.strip()
        team.selected_tracks_json = list(selected_tracks)
        team.starter_task_choice = starter_task_choice.strip()
        team.updated_at = now
    else:
        code = await _allocate_unique_invite_code(session)
        team = Team(
            name=team_name.strip(),
            invite_code=code,
            captain_user_id=captain.id,
            affiliation=affiliation.strip(),
            members_note=members_note.strip(),
            selected_tracks_json=list(selected_tracks),
            starter_task_choice=starter_task_choice.strip(),
            max_members=DEFAULT_MAX_TEAM_MEMBERS,
            status="active",
            created_at=now,
            updated_at=now,
        )
        session.add(team)
        await session.flush()
        session.add(TeamMember(team_id=team.id, user_id=captain.id, role="captain", joined_at=now))

    sync_report: dict[str, list[str]] = {"added": [], "already_in_team": [], "not_found": [], "conflicts": []}
    if member_identifiers:
        cur_count = int(
            (await session.execute(select(func.count(TeamMember.id)).where(TeamMember.team_id == team.id))).scalar()
            or 0
        )
        for raw_ident in dict.fromkeys(s.strip() for s in member_identifiers if s and s.strip()):
            u = await resolve_user_by_identifier(session, raw_ident)
            if u is None:
                sync_report["not_found"].append(raw_ident)
                continue
            other_tm = await session.scalar(select(TeamMember).where(TeamMember.user_id == u.id))
            if other_tm is not None:
                if other_tm.team_id == team.id:
                    sync_report["already_in_team"].append(u.handle)
                else:
                    sync_report["conflicts"].append(u.handle)
                continue
            if cur_count >= int(team.max_members or DEFAULT_MAX_TEAM_MEMBERS):
                sync_report["conflicts"].append(f"{u.handle}(队伍已满)")
                continue
            session.add(TeamMember(team_id=team.id, user_id=u.id, role="member", joined_at=now))
            cur_count += 1
            sync_report["added"].append(u.handle)

    return team, sync_report


async def join_team_by_code(session: AsyncSession, user: User, invite_code: str) -> Team:
    clean_code = invite_code.strip().upper()
    if not clean_code:
        raise HTTPException(status_code=400, detail="请输入队伍邀请码")

    team = await session.scalar(select(Team).where(func.upper(Team.invite_code) == clean_code))
    if team is None:
        raise HTTPException(status_code=404, detail="邀请码无效或队伍不存在，请向队长核实最新邀请码")

    existing_tm = await session.scalar(select(TeamMember).where(TeamMember.user_id == user.id))
    if existing_tm is not None:
        if existing_tm.team_id == team.id:
            return team
        raise HTTPException(status_code=409, detail="你已属于另一支队伍，请先退出原队伍后再加入新队伍")

    cur_count = int(
        (await session.execute(select(func.count(TeamMember.id)).where(TeamMember.team_id == team.id))).scalar() or 0
    )
    max_m = int(team.max_members or DEFAULT_MAX_TEAM_MEMBERS)
    if cur_count >= max_m:
        raise HTTPException(status_code=409, detail=f"该队伍已达到人数上限（{max_m} 人）")

    session.add(TeamMember(team_id=team.id, user_id=user.id, role="member", joined_at=utcnow()))
    await session.flush()
    return team


async def add_member_to_team(
    session: AsyncSession,
    team: Team,
    identifier: str,
) -> User:
    target = await resolve_user_by_identifier(session, identifier)
    if target is None:
        raise HTTPException(
            status_code=404,
            detail=f"未找到账号「{identifier.strip()}」，请让队友先使用他山或 GitHub 登录平台一次，或直接把邀请码发给队友加入。",
        )
    existing_tm = await session.scalar(select(TeamMember).where(TeamMember.user_id == target.id))
    if existing_tm is not None:
        if existing_tm.team_id == team.id:
            return target
        raise HTTPException(status_code=409, detail=f"@{target.handle} 已加入其他队伍，无法重复入队")

    cur_count = int(
        (await session.execute(select(func.count(TeamMember.id)).where(TeamMember.team_id == team.id))).scalar() or 0
    )
    max_m = int(team.max_members or DEFAULT_MAX_TEAM_MEMBERS)
    if cur_count >= max_m:
        raise HTTPException(status_code=409, detail=f"队伍人数已达上限（{max_m} 人）")

    session.add(TeamMember(team_id=team.id, user_id=target.id, role="member", joined_at=utcnow()))
    await session.flush()
    return target


async def remove_member_from_team(
    session: AsyncSession,
    team: Team,
    target_user_id: int,
    *,
    allow_captain_disband: bool = False,
) -> dict[str, Any]:
    tm = await session.scalar(
        select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.user_id == target_user_id)
    )
    if tm is None:
        raise HTTPException(status_code=404, detail="该用户不在此队伍中")

    all_members = (
        await session.execute(
            select(TeamMember).where(TeamMember.team_id == team.id).order_by(TeamMember.joined_at, TeamMember.id)
        )
    ).scalars().all()

    if tm.role == "captain":
        others = [m for m in all_members if m.user_id != target_user_id]
        if not others:
            # Disband empty team
            await session.delete(tm)
            await session.delete(team)
            legacy = await session.scalar(select(TeamRegistration).where(TeamRegistration.user_id == target_user_id))
            if legacy is not None:
                await session.delete(legacy)
            await session.flush()
            return {"disbanded": True, "removed_user_id": target_user_id}
        if not allow_captain_disband:
            raise HTTPException(
                status_code=400,
                detail="队长不可在仍有其他队员时直接退队，请先移出其他队员或联系管理员变更队长。",
            )
        # Promote next earliest member to captain
        next_cap = others[0]
        next_cap.role = "captain"
        team.captain_user_id = next_cap.user_id
        await session.delete(tm)
        await session.flush()
        return {"disbanded": False, "removed_user_id": target_user_id, "new_captain_user_id": next_cap.user_id}

    await session.delete(tm)
    await session.flush()
    return {"disbanded": False, "removed_user_id": target_user_id}


async def rotate_team_invite(session: AsyncSession, team: Team) -> str:
    team.invite_code = await _allocate_unique_invite_code(session)
    team.updated_at = utcnow()
    await session.flush()
    return team.invite_code
