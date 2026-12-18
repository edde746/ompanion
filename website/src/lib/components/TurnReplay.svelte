{#snippet chevron()}
  <svg class="chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <path d="m4 6 4 4 4-4" />
  </svg>
{/snippet}

<figure>
  <figcaption>
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m15 4-8 8 8 8" />
    </svg>
    <div class="title">
      <strong>Upload rate limit</strong>
      <code><span>~/code/</span>api-server · dev-box</code>
    </div>
    <svg width="58" height="22" viewBox="0 0 58 22" aria-hidden="true">
      <path d="M8 5v.1M8 11v.1M8 17v.1" stroke-width="2.6" />
      <path d="M35 3.5h19v15H35zM48 4v14m0-10h6m-6 6h6" />
    </svg>
  </figcaption>

  <p class="prompt">Limit each client to 60 uploads a minute and run the tests.</p>

  <details open>
    <summary>Worked for 8s · 3 tool calls · 1 file edited {@render chevron()}</summary>
    <details class="tool" name="session-tool">
      <summary>
        <code>read</code>
        <code class="file">src/routes/upload.ts</code>
        <span>3 lines</span>
        {@render chevron()}
      </summary>
      <code class="output">
        <span><i>18</i><b>if</b> (!limit.allowed) {'{'}</span>
        <span><i>19</i>  <b>return</b> deny(res, 429);</span>
        <span><i>20</i>{'}'}</span>
      </code>
    </details>

    <details class="tool" name="session-tool" open>
      <summary>
        <code>edit</code>
        <code class="file">src/lib/rate-limit.ts</code>
        <span>+1 −1</span>
        {@render chevron()}
      </summary>
      <code class="output">
        <span><i>7</i>const windowMs = 60_000;</span>
        <span class="removed"><i>8</i>const perMinute = <mark>120</mark>;</span>
        <span class="added"><i></i>const perMinute = <mark>60</mark>;</span>
      </code>
    </details>

    <details class="tool" name="session-tool">
      <summary>
        <code>bash</code>
        <code>$ npm test</code>
        <span>0.4 s</span>
        {@render chevron()}
      </summary>
      <code class="output tests">
        <span>upload.test.ts</span>
        <span>  ✓ accepts 60 requests</span>
        <span>  ✓ rejects the 61st with 429</span>
      </code>
    </details>
  </details>

  <div class="answer">
    <p>The 61st upload now returns <code>429</code>. Both tests passed.</p>
    <div class="facts">
      Fast <span>·</span> 7.4K in <span>·</span> 96 out <span>·</span> 8.4 s
      <svg width="52" height="16" viewBox="0 0 52 16" aria-hidden="true">
        <path d="M8 3a5.5 5.5 0 1 1-3.8 1.5M10 1 8 3l2 2M40 1h9v11h-9zM37 4v11h9" />
      </svg>
    </div>
  </div>

  <div class="composer" aria-hidden="true">
    Message omp
    <div class="toolbar">
      <svg width="17" height="17" viewBox="0 0 20 20">
        <path d="m8 4 1.8 6.2L16 12l-6.2 1.8L8 20l-1.8-6.2L0 12l6.2-1.8ZM15 1v6m-3-3h6" />
      </svg>
      Fast {@render chevron()}
      <svg width="17" height="17" viewBox="0 0 20 20">
        <path d="M10 4a3 3 0 0 0-6 0C2 4 1 7 3 9c-3 2-1 6 1 6a3 3 0 0 0 6 1V4a3 3 0 0 1 6 0
          c2 0 3 3 1 5 3 2 1 6-1 6a3 3 0 0 1-6 1M4 4l1 2m11-2-1 2M4 15l2-2m10 2-2-2M7 9h6" />
      </svg>
      Off {@render chevron()}
      <svg width="14" height="14" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="6" stroke="#333" />
        <circle cx="8" cy="8" r="6" pathLength="100" stroke-dasharray="6 94" transform="rotate(-90 8 8)" />
      </svg>
      6%
      <svg class="attach" width="19" height="19" viewBox="0 0 20 20">
        <path d="M15 6v7a5 5 0 0 1-10 0V5a3.5 3.5 0 0 1 7 0v8a1.75 1.75 0 0 1-3.5 0V6" />
      </svg>
      <svg class="send" width="36" height="36" viewBox="0 0 36 36">
        <path d="M18 25V11m-6 6 6-6 6 6" />
      </svg>
    </div>
  </div>
</figure>

<style>
  figure {
    display: flex;
    flex-direction: column;
    min-height: 32rem;
    gap: 0.75rem;
    padding: 1rem 0.875rem 0.875rem;
    font-size: 0.9375rem;
    line-height: 1.45;
  }

  svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .toolbar circle {
    stroke-width: 3;
    stroke-linecap: butt;
  }

  code {
    font-family: var(--font-mono);
  }

  figcaption,
  summary,
  .facts,
  .toolbar {
    display: flex;
    align-items: center;
  }

  figcaption {
    gap: 0.75rem;
    margin-bottom: 0.625rem;
    font-size: 0.875rem;
  }

  .title {
    min-width: 0;
    flex: 1;
  }

  .title code,
  summary code + code {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .title code {
    color: var(--color-text-muted);
    font-size: 0.6875rem;
  }

  .prompt {
    align-self: flex-end;
    max-width: 88%;
    border-radius: 12px;
    padding: 0.75rem 1rem;
    background: #1a1a1a;
    text-wrap: pretty;
  }

  summary,
  .facts {
    gap: 0.5rem;
    color: var(--color-text-muted);
    font-size: 0.8125rem;
  }

  summary {
    list-style: none;
    cursor: pointer;
    border-radius: 4px;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary:hover,
  summary:focus-visible {
    color: var(--color-text);
  }

  details[open] > summary .chevron {
    rotate: 180deg;
  }

  .tool summary {
    min-height: 2.125rem;
    padding-inline: 0.25rem;
    font-size: 0.75rem;
  }

  .tool summary::before {
    content: '';
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #87c99c;
  }

  .tool summary code:first-child {
    color: var(--color-text);
    font-weight: 700;
  }

  .file {
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .tool summary span {
    flex: none;
    margin-left: auto;
  }

  .output {
    display: block;
    margin-left: 1.375rem;
    border-radius: 6px;
    overflow: hidden;
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  .output b {
    font-weight: inherit;
    color: #da86f5;
  }

  .output span {
    display: block;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .output i {
    display: inline-block;
    width: 3.75ch;
    margin-right: 1ch;
    font-style: normal;
    text-align: right;
    color: #999;
  }

  .output i::after {
    content: '  ';
  }

  .removed {
    background: #301415;
  }

  .removed i::after {
    content: ' −';
    color: #f59a9a;
  }

  .added {
    background: #10291b;
  }

  .added i::after {
    content: ' +';
    color: #8ad2a5;
  }

  mark {
    background: #793334;
    color: inherit;
  }

  .added mark {
    background: #235a39;
  }

  .tests {
    color: #8ad2a5;
  }

  .answer {
    margin-bottom: 0.5rem;
  }

  .answer code {
    border-radius: 3px;
    padding: 0.0625rem 0.25rem;
    background: #202020;
    font-size: 0.9em;
  }

  .facts {
    margin-top: 0.5rem;
  }

  .facts span {
    opacity: 0.6;
  }

  .composer {
    margin-top: auto;
    border-radius: 12px;
    padding: 0.75rem 0.5rem 0.5rem 0.75rem;
    color: var(--color-text-muted);
    background: var(--color-surface-container);
    font-size: 0.875rem;
  }

  .toolbar {
    gap: 0.375rem;
  }

  .toolbar .chevron {
    margin-right: 0.375rem;
  }

  .attach {
    margin-inline: auto 0.5rem;
  }

  .send {
    border-radius: 50%;
    color: black;
    background: var(--color-text);
  }

  @media (max-width: 26rem) {
    figure {
      padding-inline: 0.75rem;
      font-size: 0.875rem;
    }

    .output,
    .facts,
    summary {
      font-size: 0.75rem;
    }

    .tool summary,
    .facts,
    .toolbar {
      gap: 0.25rem;
    }

    .toolbar .chevron {
      margin-right: 0;
    }
  }

  @media (max-width: 22rem) {
    .title span {
      display: none;
    }
  }

  /* Selecting the tour item starts a single pass. No timer or hidden copy of the chat. */
  @media screen and (prefers-reduced-motion: no-preference) {
    .tool,
    .answer {
      animation: arrive 300ms var(--ease-standard) backwards;
    }

    .tool:nth-of-type(2) {
      animation-delay: 400ms;
    }

    .tool:nth-of-type(3) {
      animation-delay: 950ms;
    }

    .answer {
      animation-delay: 1.35s;
    }

    figure:focus-within .tool,
    figure:focus-within .answer {
      animation: none;
    }
  }

  @keyframes arrive {
    from {
      opacity: 0;
      translate: 0 0.375rem;
    }
  }

  @media print {
    figure,
    .prompt,
    .added,
    .removed,
    mark,
    .added mark,
    .answer code {
      background: white;
    }
  }
</style>
