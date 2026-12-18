<script lang="ts">
  const machines = [
    {
      name: 'dev-box',
      project: '~/code/api-server',
      sessions: [
        { title: 'Limit upload requests', time: 'now', state: 'active' },
        { title: 'Fix flaky tests', time: '3h' },
      ],
    },
    {
      name: 'build-server',
      project: '~/work/pipeline',
      sessions: [
        { title: 'Test staging deploy', time: '1m', state: 'waiting' },
        { title: 'Nightly deploy notes', time: '2h' },
      ],
    },
  ];
</script>

{#snippet chevron()}
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
{/snippet}

<div class="sidebar" role="img" aria-label="Sessions on dev-box and build-server, with a staging deploy
  waiting for approval.">
  <div class="heading">
    Machines
    <svg width="90" height="20" viewBox="0 0 90 20" aria-hidden="true">
      <circle cx="9" cy="9" r="6" />
      <path d="m14 14 4 4m28-15v14m-7-7h14m30-6v.2m0 5.8v.2m0 5.8v.2" />
    </svg>
  </div>
  {#each machines as machine (machine.name)}
    <div class="machine">
      {@render chevron()}
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 4h18v6H3zM3 14h18v6H3zM6 7h1m-1 10h1" />
        <circle cx="20" cy="5" r="4" fill="var(--color-emerald)" stroke="#0b0b0b" />
      </svg>
      {machine.name}
    </div>
    <div class="project">
      {@render chevron()}
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 5h7l2 3h9v12H3z" />
      </svg>
      {machine.project}
    </div>
    {#each machine.sessions as session (session.title)}
      {@const waiting = session.state === 'waiting'}
      <div class="session" class:active={session.state === 'active'}>
        <span class="status" class:waiting>{waiting ? '?' : ''}</span>
        {session.title}
        <span class="time">{session.time}</span>
      </div>
    {/each}
  {/each}
</div>

<style>
  .sidebar {
    padding: 1.25rem 0.75rem;
    font-size: clamp(0.875rem, 3.8vw, 1rem);
  }

  .sidebar > div {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.55rem 0.75rem;
  }

  svg {
    flex: none;
    fill: none;
    stroke: var(--color-text-muted);
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.8;
  }

  .sidebar .heading {
    justify-content: space-between;
    padding-top: 0;
    font-weight: 700;
  }

  .machine {
    margin-top: 0.625rem;
    font-weight: 600;
  }

  .project,
  .time {
    color: var(--color-text-muted);
    font-size: 0.875em;
  }

  .sidebar .session {
    padding-left: 2.375rem;
  }

  .time {
    margin-left: auto;
  }

  .active {
    border-radius: var(--radius);
    background: #262626;
    font-weight: 600;
  }

  .status {
    display: grid;
    flex: none;
    width: 1rem;
    height: 1rem;
    place-items: center;
  }

  .status:empty::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-text-muted);
  }

  .waiting {
    border-radius: 50%;
    background: #e6b35c;
    color: #141414;
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1;
  }
</style>
