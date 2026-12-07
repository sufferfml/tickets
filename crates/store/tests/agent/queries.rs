use super::*;

#[tokio::test]
async fn session_metadata_tracks_commits_and_disappears_on_deletion() {
    let local = LocalCatalog::open_in_memory("metadata").await.unwrap();
    let created = create(&local).await;
    assert_eq!(
        local.agent_session(created.session.id).await.unwrap(),
        Some(created.session.clone())
    );
    let mut changes = transaction(&created.session);
    let running = run(created.session.id, 1);
    changes.runs = vec![running.clone()];
    changes.events = vec![event(created.session.id, EventKind::Run, running)];
    local.agent_commit(changes).await.unwrap();
    let snapshot = local
        .agent_snapshot(created.session.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(snapshot.session.last_event_seq.as_i64(), 1);
    assert_eq!(
        local.agent_session(created.session.id).await.unwrap(),
        Some(snapshot.session)
    );
    local
        .delete_workspace_session(created.session.id)
        .await
        .unwrap();
    assert!(
        local
            .agent_session(created.session.id)
            .await
            .unwrap()
            .is_none()
    );
    local.close().await.unwrap();
}

#[tokio::test]
async fn noncanonical_or_unrelated_delete_receipts_do_not_release_admission() {
    let local = LocalCatalog::open_in_memory("receipts").await.unwrap();
    let mut creation = command(&local, None).await;
    creation.method = "_deskfleet/session/create".into();
    let operation_id = creation.operation_id.clone();
    let created = local
        .agent_create_session(AgentCreateSession {
            command: creation,
            workspace_id: None,
            provider: "codex".into(),
            title: "Quota".into(),
            context: SessionContext::Directory,
            inherited_turn_count: 0,
            admission_generation: Some(operation_id.clone()),
            yolo: false,
            yolo_actor: None,
            super_agent: false,
        })
        .await
        .unwrap();
    let unrelated = create(&local).await;
    let mut rejected = command(&local, Some(created.session.id)).await;
    rejected.method = "_deskfleet/session/delete".into();
    rejected.is_canonical = false;
    rejected.status = CommandStatus::Rejected;
    let mut other = command(&local, Some(unrelated.session.id)).await;
    other.method = "_deskfleet/session/delete".into();
    for receipt in [rejected, other] {
        local
            .agent_commit(AgentCommit {
                command: Some(receipt),
                ..Default::default()
            })
            .await
            .unwrap();
    }
    for id in [created.session.id, unrelated.session.id] {
        local.delete_workspace_session(id).await.unwrap();
    }
    assert!(!local.agent_admission_deleted(&operation_id).await.unwrap());
    let mut canonical = command(&local, Some(created.session.id)).await;
    canonical.method = "_deskfleet/session/delete".into();
    local
        .agent_commit(AgentCommit {
            command: Some(canonical),
            ..Default::default()
        })
        .await
        .unwrap();
    assert!(local.agent_admission_deleted(&operation_id).await.unwrap());
    local.close().await.unwrap();
}

#[tokio::test]
async fn command_revision_tracks_receipt_only_changes_and_survives_restart() {
    let file = File::new();
    let local = LocalCatalog::open(&file.0, "revisions").await.unwrap();
    let created = create(&local).await;
    let id = created.session.id;
    let (commands, first) = local.agent_commands_since(id, -1).await.unwrap();
    assert_eq!(commands, vec![created.command.clone()]);
    assert!(first > 0);
    assert_eq!(
        local.agent_commands_since(id, first).await.unwrap(),
        (vec![], first)
    );

    let mut receipt = command(&local, Some(id)).await;
    local
        .agent_commit(AgentCommit {
            command: Some(receipt.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let (commands, accepted) = local.agent_commands_since(id, first).await.unwrap();
    assert_eq!(commands, vec![receipt.clone()]);
    assert!(accepted > first);
    assert_eq!(
        local
            .agent_session(id)
            .await
            .unwrap()
            .unwrap()
            .last_event_seq
            .as_i64(),
        0
    );
    create(&local).await; // A different Session's revision must not move this cursor.
    assert_eq!(
        local.agent_commands_since(id, accepted).await.unwrap(),
        (vec![], accepted)
    );

    receipt.status = CommandStatus::Completed;
    receipt.completed_at = Some(TIME.into());
    local
        .agent_commit(AgentCommit {
            command: Some(receipt.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    local.close().await.unwrap();
    let local = LocalCatalog::open(&file.0, "revisions").await.unwrap();
    let (commands, completed) = local.agent_commands_since(id, accepted).await.unwrap();
    assert_eq!(commands, vec![receipt]);
    assert!(completed > accepted);
    assert_eq!(
        local.agent_commands_since(id, completed).await.unwrap(),
        (vec![], completed)
    );
    assert!(local.agent_commands_since(id, -2).await.is_err());
    local.close().await.unwrap();
}

#[tokio::test]
async fn snapshot_pages_and_recovery_filter_keep_session_boundaries() {
    let local = LocalCatalog::open_in_memory("batch").await.unwrap();
    let busy = create(&local).await.session;
    let idle = create(&local).await.session;
    let provisioning = create(&local).await.session;
    for session in [&busy, &idle] {
        let mut change = transaction(session);
        let ready = AgentSessionRecord {
            lifecycle: SessionLifecycle::Ready,
            ..session.clone()
        };
        change.session = Some(ready.clone());
        change
            .events
            .push(event(session.id, EventKind::Session, ready));
        if session.id == busy.id {
            let running = run(session.id, 1);
            change
                .events
                .push(event(session.id, EventKind::Run, &running));
            change.runs.push(running);
        }
        local.agent_commit(change).await.unwrap();
    }
    assert_eq!(
        local.agent_recovery_ids().await.unwrap(),
        [busy.id, provisioning.id]
    );
    let missing = AgentSessionId::from(999);
    let page = local
        .agent_snapshots(&[idle.id, missing, busy.id, idle.id])
        .await
        .unwrap();
    assert_eq!(
        page.iter().map(|snap| snap.session.id).collect::<Vec<_>>(),
        [idle.id, busy.id]
    );
    assert!(page[0].runs.is_empty());
    assert_eq!(page[1].runs, [run(busy.id, 1)]);

    // Older session records may lack createdBy. Only the first canonical create/fork
    // receipt qualifies, even if later commands target the same Session.
    let mut first = command(&local, Some(busy.id)).await;
    first.method = "_deskfleet/session/fork".into();
    let expected = first.actor.clone();
    let mut later = command(&local, Some(busy.id)).await;
    later.actor = parse(json!({"kind":"user","userId":"user","deviceId":"device"}));
    later.method = "_deskfleet/session/create".into();
    for receipt in [first, later] {
        local
            .agent_commit(AgentCommit {
                command: Some(receipt),
                ..Default::default()
            })
            .await
            .unwrap();
    }
    let owners = local
        .agent_creation_actors(&[idle.id, missing, busy.id])
        .await
        .unwrap();
    assert_eq!(
        owners.into_iter().collect::<Vec<_>>(),
        [(busy.id, expected)]
    );
    local.close().await.unwrap();
}

#[tokio::test]
async fn history_capture_pages_keep_independent_session_and_receipt_cursors() {
    use deskfleet_store::HistoryCursor;
    let local = LocalCatalog::open_in_memory("history-capture")
        .await
        .unwrap();
    let mut cursors = std::collections::BTreeMap::new();
    let mut sessions = Vec::new();
    for after in [0, 198] {
        let session = create(&local).await.session;
        let mut changes = transaction(&session);
        changes.events = (0..202)
            .map(|_| event(session.id, EventKind::Run, run(session.id, 1)))
            .collect();
        local.agent_commit(changes).await.unwrap();
        let (_, revision) = local.agent_commands_since(session.id, -1).await.unwrap();
        let after_revision = if after == 0 { -1 } else { revision };
        cursors.insert(
            session.id,
            HistoryCursor {
                after_seq: after.into(),
                after_revision: after_revision.into(),
            },
        );
        sessions.push((session.id, after_revision));
    }
    let captures = local.agent_history_captures(cursors).await.unwrap();
    assert_eq!(captures.len(), 2);
    for (index, capture) in captures.iter().enumerate() {
        let (id, after_revision) = sessions[index];
        assert_eq!(
            capture.snapshot,
            local.agent_snapshot(id).await.unwrap().unwrap()
        );
        let (commands, revision) = local
            .agent_commands_since(id, after_revision)
            .await
            .unwrap();
        assert_eq!(capture.commands, commands);
        assert_eq!(capture.revision.as_i64(), revision);
        assert_eq!(capture.events.len(), [200, 4][index]);
        assert_eq!(capture.events[0].seq.as_i64(), [1, 199][index]);
    }
    let pages = local
        .agent_history_pages(sessions.iter().map(|(id, _)| (*id, 200.into())).collect())
        .await
        .unwrap();
    for (id, events) in pages {
        assert_eq!(events.len(), 2);
        assert!(events.iter().all(|e| e.event.session_id == id));
        assert_eq!(events[0].seq.as_i64(), 201);
    }
}

#[tokio::test]
async fn session_states_reflect_activity_precedence_completion_and_archive_atomically() {
    use deskfleet_store::AgentSessionActivity;

    let local = LocalCatalog::open_in_memory("states").await.unwrap();
    let created = create(&local).await;
    let id = created.session.id;

    // Fresh session starts idle at seq 0.
    let initial = local.agent_session_states().await.unwrap();
    assert_eq!(initial.len(), 1);
    assert_eq!(initial[0].id, id);
    assert_eq!(initial[0].archive_state, "active");
    assert_eq!(initial[0].last_event_seq.as_i64(), 0);
    assert_eq!(initial[0].working, AgentSessionActivity::Idle);
    assert_eq!(
        serde_json::to_value(&initial[0]).unwrap()["working"],
        json!(false)
    );

    // Commit running run + input + running turn -> working: "working".
    let submit = command(&local, Some(id)).await;
    let dispatch = command(&local, Some(id)).await;
    let user_input = input(&local, &submit, 1).await;
    let mut turn: AgentTurn = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "initialInputId": user_input.id,
        "dispatchCommandId": dispatch.id,
        "runGeneration": 1,
        "state": "running",
        "startedAt": TIME,
    }));
    let mut c1 = transaction(&created.session);
    c1.command = Some(submit);
    c1.runs = vec![run(id, 1)];
    c1.inputs = vec![user_input];
    c1.events = vec![event(id, EventKind::Run, run(id, 1))];
    let r1 = local.agent_commit(c1).await.unwrap();

    let mut c2 = transaction(r1.session.as_ref().unwrap());
    c2.command = Some(dispatch);
    c2.turns = vec![turn.clone()];
    c2.events = vec![event(id, EventKind::Turn, &turn)];
    let r2 = local.agent_commit(c2).await.unwrap();

    let during_turn = local.agent_session_states().await.unwrap();
    assert_eq!(during_turn[0].working, AgentSessionActivity::Working);
    assert_eq!(
        during_turn[0].last_event_seq,
        r2.session.as_ref().unwrap().last_event_seq
    );
    assert_eq!(
        serde_json::to_value(&during_turn[0]).unwrap()["working"],
        json!("working")
    );

    // Pending elicitation outranks running turn -> "question".
    let mut elicitation: AgentElicitation = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "runGeneration": 1,
        "turnId": turn.id,
        "request": {"message": "Proceed?", "mode": "form", "requestedSchema": {"type": "object", "properties": {}}},
        "state": "pending",
        "createdAt": TIME,
    }));
    let mut c3 = transaction(r2.session.as_ref().unwrap());
    c3.elicitations = vec![elicitation.clone()];
    c3.events = vec![event(id, EventKind::Elicitation, &elicitation)];
    let r3 = local.agent_commit(c3).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Question
    );

    // Pending permission outranks both elicitation and running turn -> "permission".
    let mut permission: AgentPermission = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "runGeneration": 1,
        "turnId": turn.id,
        "request": {"sessionId": "p", "options": [], "toolCall": {"toolCallId": "tc-1", "title": "ls"}},
        "state": "pending",
        "createdAt": TIME,
    }));
    let mut c4 = transaction(r3.session.as_ref().unwrap());
    c4.permissions = vec![permission.clone()];
    c4.events = vec![event(id, EventKind::Permission, &permission)];
    let r4 = local.agent_commit(c4).await.unwrap();
    let with_perm = local.agent_session_states().await.unwrap();
    assert_eq!(with_perm[0].working, AgentSessionActivity::Permission);
    assert_eq!(
        serde_json::to_value(&with_perm[0]).unwrap()["working"],
        json!("permission")
    );

    // Resolving permission, elicitation, and completing turn returns to Idle (matching session 60).
    permission.state = PermissionState::Resolved;
    permission.resolved_at = Some(TIME.into());
    elicitation.state = ElicitationState::Resolved;
    elicitation.resolved_at = Some(TIME.into());
    turn.state = TurnState::Completed;
    turn.ended_at = Some(TIME.into());
    let mut c5 = transaction(r4.session.as_ref().unwrap());
    c5.permissions = vec![permission];
    c5.elicitations = vec![elicitation];
    c5.turns = vec![turn];
    c5.events = vec![event(id, EventKind::Turn, c5.turns[0].clone())];
    let r5 = local.agent_commit(c5).await.unwrap();
    let completed = local.agent_session_states().await.unwrap();
    assert_eq!(completed[0].archive_state, "active");
    assert_eq!(completed[0].working, AgentSessionActivity::Idle);
    assert_eq!(
        completed[0].last_event_seq,
        r5.session.as_ref().unwrap().last_event_seq
    );

    // Archiving retains Idle and updates archive_state.
    let mut archived_session = r5.session.unwrap();
    archived_session.archive_state = ArchiveState::Archived;
    let mut c6 = transaction(&archived_session);
    c6.session = Some(archived_session.clone());
    c6.events = vec![event(id, EventKind::Session, &archived_session)];
    local.agent_commit(c6).await.unwrap();
    let archived = local.agent_session_states().await.unwrap();
    assert_eq!(archived[0].archive_state, "archived");
    assert_eq!(archived[0].working, AgentSessionActivity::Idle);

    local.close().await.unwrap();
}

#[tokio::test]
async fn agent_session_states_keep_accepted_uncompleted_url_elicitation_as_question_until_complete_or_turn_end()
 {
    use deskfleet_store::AgentSessionActivity;

    let local = LocalCatalog::open_in_memory("URL Elicitation Activity Machine")
        .await
        .unwrap();
    let created = create(&local).await;
    let id = created.session.id;

    let submit = command(&local, Some(id)).await;
    let dispatch = command(&local, Some(id)).await;
    let user_input = input(&local, &submit, 1).await;
    let mut turn: AgentTurn = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "initialInputId": user_input.id,
        "dispatchCommandId": dispatch.id,
        "runGeneration": 1,
        "state": "running",
        "startedAt": TIME,
    }));
    let mut c1 = transaction(&created.session);
    c1.command = Some(submit);
    c1.runs = vec![run(id, 1)];
    c1.inputs = vec![user_input];
    c1.events = vec![event(id, EventKind::Run, run(id, 1))];
    let r1 = local.agent_commit(c1).await.unwrap();

    let mut c2 = transaction(r1.session.as_ref().unwrap());
    c2.command = Some(dispatch);
    c2.turns = vec![turn.clone()];
    c2.events = vec![event(id, EventKind::Turn, &turn)];
    let r2 = local.agent_commit(c2).await.unwrap();

    // 1. Pending URL elicitation -> Question.
    let mut url_q: AgentElicitation = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "runGeneration": 1,
        "turnId": turn.id,
        "request": {
            "sessionId": "p",
            "mode": "url",
            "elicitationId": "browser-1",
            "message": "Continue in browser",
            "url": "https://example.invalid/continue",
        },
        "state": "pending",
        "createdAt": TIME,
    }));
    let mut c3 = transaction(r2.session.as_ref().unwrap());
    c3.elicitations = vec![url_q.clone()];
    c3.events = vec![event(id, EventKind::Elicitation, &url_q)];
    let r3 = local.agent_commit(c3).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Question
    );

    // 2. Accepted URL elicitation without completedAt during active turn -> STILL Question.
    url_q.state = ElicitationState::Resolved;
    url_q.response = Some(json!({ "action": "accept" }));
    url_q.resolved_at = Some(TIME.into());
    let mut c4 = transaction(r3.session.as_ref().unwrap());
    c4.elicitations = vec![url_q.clone()];
    c4.events = vec![event(id, EventKind::Elicitation, &url_q)];
    let r4 = local.agent_commit(c4).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Question
    );

    // 3. Browser completion sets completedAt -> drops back to Working while turn runs.
    url_q.completed_at = Some(TIME.into());
    let mut c5 = transaction(r4.session.as_ref().unwrap());
    c5.elicitations = vec![url_q.clone()];
    c5.events = vec![event(id, EventKind::Elicitation, &url_q)];
    let r5 = local.agent_commit(c5).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Working
    );

    // 4. Declined URL elicitation does NOT stay Question.
    let declined_q: AgentElicitation = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "runGeneration": 1,
        "turnId": turn.id,
        "request": {
            "sessionId": "p",
            "mode": "url",
            "elicitationId": "browser-2",
            "message": "Continue in browser",
            "url": "https://example.invalid/continue-2",
        },
        "state": "resolved",
        "response": { "action": "decline" },
        "createdAt": TIME,
        "resolvedAt": TIME,
    }));
    let mut c6 = transaction(r5.session.as_ref().unwrap());
    c6.elicitations = vec![declined_q.clone()];
    c6.events = vec![event(id, EventKind::Elicitation, &declined_q)];
    let r6 = local.agent_commit(c6).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Working
    );

    // 5. Accepted uncompleted URL elicitation clears to Idle once its owning turn finishes.
    let uncompleted_q: AgentElicitation = parse(json!({
        "id": local.agent_allocate_id().await.unwrap().to_string(),
        "sessionId": id,
        "runGeneration": 1,
        "turnId": turn.id,
        "request": {
            "sessionId": "p",
            "mode": "url",
            "elicitationId": "browser-3",
            "message": "Continue in browser",
            "url": "https://example.invalid/continue-3",
        },
        "state": "resolved",
        "response": { "action": "accept" },
        "createdAt": TIME,
        "resolvedAt": TIME,
    }));
    let mut c7 = transaction(r6.session.as_ref().unwrap());
    c7.elicitations = vec![uncompleted_q.clone()];
    c7.events = vec![event(id, EventKind::Elicitation, &uncompleted_q)];
    let r7 = local.agent_commit(c7).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Question
    );

    turn.state = TurnState::Completed;
    turn.ended_at = Some(TIME.into());
    let mut c8 = transaction(r7.session.as_ref().unwrap());
    c8.turns = vec![turn.clone()];
    c8.events = vec![event(id, EventKind::Turn, &turn)];
    local.agent_commit(c8).await.unwrap();
    assert_eq!(
        local.agent_session_states().await.unwrap()[0].working,
        AgentSessionActivity::Idle
    );

    local.close().await.unwrap();
}
