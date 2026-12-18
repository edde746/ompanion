<script lang="ts">
  import MachineList from './MachineList.svelte';
  import TurnReplay from './TurnReplay.svelte';

  const uploadDiff = [
    'async function upload(req, res) {',
    '  const decision = allowance(req);',
    '  if (!decision.allowed) {',
    '    tooManyRequests(res, decision.retryAfterSeconds);',
    '    return;',
    '  }',
    '  const body = await readBody(req);',
  ];

  const features = [
    {
      title: 'Machines',
      icon: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h1m-1 10h1',
      description: 'Work locally or connect over SSH, through jump hosts or over Tailscale.',
      preview: machines,
    },
    {
      title: 'Sessions',
      icon: 'M21 12a9 9 0 0 1-13 8l-5 1 1-5a9 9 0 1 1 17-4ZM8 10h8m-8 4h5',
      description: 'Watch tool calls stream in. Close the app and your session keeps running on the machine.',
      preview: session,
    },
    {
      title: 'Approvals',
      icon: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5zM8.5 12l2.5 2.5 4.5-5',
      description: 'Review a command on your phone. Approve or deny it once, across all your devices.',
      preview: approvals,
    },
    {
      title: 'Git diffs',
      icon: 'M12 3v18M3 12h6m-3-3v6m9-3h6',
      description: 'Open a file to see exactly what changed since the last commit.',
      preview: changes,
    },
    {
      title: 'Terminal',
      icon: 'M4 6l6 6-6 6m9 0h7',
      description: 'Run commands in a shell on the same machine, without leaving ompanion.',
      preview: shell,
    },
  ];
</script>

{#snippet machines()}
  <div class="hosts"><MachineList /></div>
{/snippet}

{#snippet session()}
  <div class="chat"><TurnReplay /></div>
{/snippet}

{#snippet approvals()}
  <div class="approval" role="img" aria-label="A request to approve or deny running sh scripts/smoke.sh.">
    <strong>Allow bash?</strong>
    <span>Smoke-testing the staging deploy</span>
    <code>sh scripts/smoke.sh</code>
    <div class="choices"><span>Approve</span><span>Deny</span></div>
  </div>
{/snippet}

{#snippet changes()}
  <div class="diff" role="img" aria-label="A Git diff highlighting the rate limit added to the upload endpoint.">
    <div class="filename">src/routes/upload.ts</div>
    {#each uploadDiff as line, index (index)}
      {@const added = index > 0 && index < uploadDiff.length - 1}
      <div class="line" class:added>
        <span>{17 + index}</span>
        <span>{added ? '+' : ''}</span>
        <code>{line}</code>
      </div>
    {/each}
  </div>
{/snippet}

{#snippet shell()}
  <div class="terminal" role="img" aria-label="Git status showing the modified upload route and new rate limiter.">
    <div><span class="user">omp@dev-box</span>:<span class="path">~/code/api-server</span></div>
    <div>$ git status --short</div>
    <div><span class="change"> M</span> src/routes/upload.ts</div>
    <div><span class="change">??</span> src/lib/rate-limit.ts</div>
    <div class="prompt">$ <span class="cursor"></span></div>
  </div>
{/snippet}

<section id="features" class="page-section" aria-labelledby="features-title">
  <div class="tour">
    <h2 id="features-title" class="display">One session, any screen.</h2>
    {#each features as feature, index (feature.title)}
      <input class="visually-hidden" type="radio" name="feature" id="feature-{index}"
        aria-describedby="description-{index}" checked={index === 0} />
      <label for="feature-{index}">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d={feature.icon} />
        </svg>
        {feature.title}
      </label>
      <p id="description-{index}">{feature.description}</p>
      <div class="preview">
        {@render feature.preview()}
      </div>
    {/each}
  </div>
</section>

<style>
  .tour {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 40%);
    min-height: 36rem;
    align-content: center;
  }

  h2 {
    max-width: 9em;
    margin-bottom: 2rem;
    font-size: var(--type-section);
  }

  label,
  p {
    position: relative;
    z-index: 1;
  }

  label {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding-block: 1.125rem;
    border-top: 1px solid var(--tile-line);
    color: var(--color-text-muted);
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    cursor: pointer;
    transition: color var(--motion-fast) var(--ease-standard);
  }

  label::after {
    content: '';
    width: 0.5rem;
    height: 0.5rem;
    margin: 0 0.5rem 0 auto;
    border-top: 1.5px solid;
    border-right: 1.5px solid;
    rotate: 45deg;
  }

  input:focus-visible + label {
    outline: 2px solid currentColor;
    outline-offset: 3px;
  }

  label:hover {
    color: var(--color-text);
  }

  input:checked + label {
    color: var(--color-lime);
  }

  input:not(:checked) + label + p,
  input:not(:checked) + label + p + .preview {
    display: none;
  }

  p {
    max-width: 42ch;
    margin: -0.625rem 0 1.375rem 2.375rem;
    color: var(--color-text-muted);
    line-height: 1.6;
    text-wrap: pretty;
  }

  .preview {
    position: absolute;
    inset: 0 0 0 42%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    isolation: isolate;
    text-align: start;
  }

  .preview::before {
    content: '';
    position: absolute;
    z-index: -1;
    inset: -10%;
    background: url('$lib/assets/aurora.webp') center / 100% auto no-repeat;
    image-rendering: pixelated;
    pointer-events: none;
  }

  .preview > * {
    width: min(78%, 28rem);
    border-radius: var(--radius-tile);
    box-shadow: 0 0 0 1px #ffffff24, 0 1.5rem 3rem #0009;
    background: #0b0b0b;
    animation: reveal 260ms var(--ease-standard);
  }

  .preview .chat {
    width: min(100%, 27.5rem);
    background: #000;
  }

  .preview .hosts {
    width: min(86%, 24rem);
  }

  .preview .approval {
    display: grid;
    gap: 1rem;
    padding: var(--tile-pad);
    background: #121212;
    color: var(--color-text-muted);
  }

  .approval strong {
    color: var(--color-text);
    font-size: 1.125rem;
  }

  .approval code,
  .choices span {
    border-radius: var(--radius);
    padding: 0.65rem 0.875rem;
    background: #202020;
    color: var(--color-text);
    font-size: 0.9375rem;
  }

  .choices {
    display: flex;
    justify-content: flex-end;
    gap: 0.625rem;
    font-weight: 600;
  }

  .choices span:first-child {
    color: #000;
    background: var(--color-text);
  }

  code,
  .diff,
  .terminal {
    font-family: var(--font-mono);
  }

  .diff,
  .terminal {
    font-size: clamp(0.75rem, 3.4vw, 0.875rem);
    line-height: 1.75;
    overflow-wrap: anywhere;
  }

  .diff {
    padding-bottom: 1rem;
  }

  .filename {
    margin-bottom: 0.75rem;
    border-bottom: 1px solid var(--tile-line);
    padding: 1rem;
  }

  .line {
    display: grid;
    grid-template-columns: 2ch 1ch minmax(0, 1fr);
    gap: 1ch;
    padding-inline: 1rem;
    color: var(--color-text-muted);
  }

  .line code {
    white-space: pre-wrap;
    color: var(--color-text);
  }

  .added {
    background: #0d2919;
    color: #93c9a7;
  }

  .preview .terminal {
    padding: var(--tile-pad);
    background: #000;
  }

  .user {
    color: #70ebba;
  }

  .path {
    color: #7ec6ff;
  }

  .change {
    white-space: pre;
    color: #ff8787;
  }

  .prompt {
    margin-top: 1em;
  }

  .cursor {
    display: inline-block;
    width: 1ch;
    height: 1.15em;
    border: 1px solid;
    vertical-align: text-bottom;
  }

  @keyframes reveal {
    from {
      opacity: 0;
      translate: 0 0.5rem;
    }
  }

  @media (max-width: 52rem) {
    .tour {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      max-width: 34rem;
      min-height: 0;
      margin-inline: auto;
      text-align: center;
    }

    h2,
    p,
    .preview {
      grid-column: 1 / -1;
    }

    h2 {
      margin-inline: auto;
    }

    label {
      grid-row: 2;
      flex-direction: column;
      gap: 0.5rem;
      padding-block: 0.875rem;
      border-top: none;
      border-bottom: 2px solid var(--tile-line);
      font-size: clamp(0.6875rem, 3.2vw, 0.9375rem);
    }

    label::after {
      display: none;
    }

    input:checked + label {
      border-color: currentColor;
    }

    p {
      grid-row: 3;
      margin: 1.25rem auto 1.75rem;
      font-size: 0.9375rem;
      text-wrap: balance;
    }

    .preview {
      grid-row: 4;
      position: relative;
      inset: auto;
      min-height: min(77vw, 25rem);
    }

    .preview > *,
    .preview .hosts {
      width: 100%;
    }
  }
</style>
