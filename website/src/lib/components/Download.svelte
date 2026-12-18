<script lang="ts">
  import { onMount } from 'svelte';
  import {
    BUILD_FROM_SOURCE_URL,
    downloads,
    PLAY_DIALOG_ID,
    PLAY_STORE_URL,
    PLAY_TEST_OPT_IN_URL,
    PLAY_TESTERS_GROUP_URL,
    RELEASES_PAGE_URL,
  } from '$lib/content/downloads';

  // Every platform is one click. With JavaScript, this device's platform is drawn as the primary one.
  let primary = $state(-1);
  let playDialog: HTMLDialogElement | undefined = $state();

  const guessPlatform = () => {
    const agent = navigator.userAgent;
    // iPadOS reports itself as a Mac; a touch screen gives it away.
    if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return 'iOS';
    if (/Android/.test(agent)) return 'Android';
    if (/Windows/.test(agent)) return 'Windows';
    if (/Macintosh|Mac OS X/.test(agent)) return 'macOS';
    if (/Linux|X11/.test(agent)) return 'Linux';
    return undefined;
  };

  // Google Play shows the app only to testers, so its button explains how to become one before sending anyone
  // to Play. Without JavaScript the button goes to Play directly.
  const openPlayDialog = () => {
    if (location.hash !== `#${PLAY_DIALOG_ID}`) history.replaceState(null, '', `#${PLAY_DIALOG_ID}`);
    playDialog?.showModal();
  };

  const onPlayDialogClose = () => {
    if (location.hash === `#${PLAY_DIALOG_ID}`) history.replaceState(null, '', location.pathname + location.search);
  };

  onMount(() => {
    const os = guessPlatform();
    primary = downloads.findIndex((download) => download.platform === os);

    const openFromHash = () => {
      if (location.hash === `#${PLAY_DIALOG_ID}`) openPlayDialog();
    };
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  });
</script>

<section id="download" class="page-section" aria-labelledby="download-title">
  <h2 id="download-title" class="display">Download ompanion</h2>

  <ul class="platforms">
    {#each downloads as download, index (download.platform)}
      <li>
        <a
          class="bar platform"
          class:bar-primary={index === primary}
          class:bar-secondary={index !== primary}
          title="{download.source} — {download.detail}"
          href={download.url}
          target={download.store ? '_blank' : undefined}
          rel={download.store ? 'noopener noreferrer' : undefined}
          onclick={download.url === PLAY_STORE_URL
            ? (event) => {
                event.preventDefault();
                openPlayDialog();
              }
            : undefined}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            {#if download.platform === 'macOS'}
              <path d="M17.3 1c.1 1.4-.5 2.8-1.4 3.8-.9 1-2.2 1.6-3.5 1.5-.1-1.3.5-2.7 1.4-3.6
                .9-1 2.3-1.6 3.5-1.7ZM21 17.2c-.4 1.3-1 2.5-1.9 3.7-1 1.4-1.8 2.1-3.1 2.1-1.2 0-2-1-3.8-1
                -1.7 0-2.6 1-3.8 1-1.3 0-2.3-1.2-3.2-2.5C2.4 16.4 2 11.6 4 8.9c1.2-1.6 2.8-2.4 4.5-2.4
                1.4 0 2.8 1 3.8 1 1 0 2.6-1.2 4.4-1.1 1.8.1 3.2.8 4.1 2.2-3.9 2.3-3.1 7 .2 8.6Z" />
            {:else if download.platform === 'Windows'}
              <path d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z" />
            {:else if download.platform === 'Linux'}
              <path fill-rule="evenodd" d="M7.5 7C7 3.5 9 1 12 1s5 2.5 4.6 6c-.2 3.8 4.7 6.7 4 11l1.5 2.5
                c.4.7 0 1.4-1 1.6l-4.1.8c-1 .2-1.8-.1-2.2-1H9.2c-.4.9-1.2 1.2-2.2 1l-4.1-.8c-1-.2-1.4-.9-1-1.6
                L3.4 18C2.7 13.7 7.8 10.8 7.5 7Zm2.9 3C8 13 6 16.2 7.5 18l2 2h5l2-2c1.5-1.8-.5-5-2.9-8L12 11z
                M9 7a1 1.5 0 1 0 2 0 1 1.5 0 1 0-2 0Zm4 0a1 1.5 0 1 0 2 0 1 1.5 0 1 0-2 0ZM10 9l2 1 2-1-2-1z" />
            {:else if download.platform === 'Android'}
              <path fill-rule="evenodd" d="m5 5 1-.6 2.5 4.2a11 11 0 0 1 7 0L18 4.4l1 .6-2.4 4.1A11 11 0 0 1 23 19H1
                A11 11 0 0 1 7.4 9.1Zm1 9a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0Zm9.6 0a1.2 1.2 0 1 0 2.4 0
                1.2 1.2 0 1 0-2.4 0Z" />
            {:else}
              <rect x="5.5" y="1.5" width="13" height="21" rx="3.5" fill="none" stroke="currentColor"
                stroke-width="2" />
              <path d="M10 4h4m-4 15.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            {/if}
          </svg>
          {download.platform}
          <span class="visually-hidden">{download.source}. {download.detail}</span>
        </a>
      </li>
    {/each}
  </ul>

  <div class="more">
    <a href={RELEASES_PAGE_URL} target="_blank" rel="noopener noreferrer">All releases</a>
    <a href={BUILD_FROM_SOURCE_URL} target="_blank" rel="noopener noreferrer">Build from source</a>
  </div>

  <dialog
    id={PLAY_DIALOG_ID}
    class="play-dialog"
    aria-labelledby="play-dialog-title"
    bind:this={playDialog}
    onclose={onPlayDialogClose}
  >
    <p class="mono-label">Google Play</p>
    <h3 id="play-dialog-title">Join the closed test first.</h3>
    <p>
      Google Play shows ompanion only to its testers until the app is public. With the Google account you use on
      Play:
    </p>
    <ol>
      <li>
        Join the
        <a class="text-link" href={PLAY_TESTERS_GROUP_URL} target="_blank" rel="noopener noreferrer"
          >edde-testers group</a
        >.
      </li>
      <li>
        Become a tester on
        <a class="text-link" href={PLAY_TEST_OPT_IN_URL} target="_blank" rel="noopener noreferrer"
          >Google Play's test page</a
        >.
      </li>
      <li>Install ompanion from Google Play.</li>
    </ol>
    <form method="dialog" class="actions">
      <a class="bar bar-primary" href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">Open Google Play</a>
      <button class="bar bar-secondary" type="submit">Close</button>
    </form>
  </dialog>
</section>

<style>
  #download {
    width: 100%;
    padding-block: clamp(5rem, 9vw, 9rem) clamp(6rem, 13vw, 12rem);
    background: url('$lib/assets/camp.webp') center bottom / 100% min(22.5vw, 27rem) no-repeat;
    image-rendering: pixelated;
    text-align: center;
  }

  h2 {
    font-size: var(--type-section);
  }

  .platforms,
  .more {
    display: flex;
    justify-content: center;
    align-items: center;
    flex-wrap: wrap;
  }

  .platforms {
    gap: 0.75rem;
    margin-top: 2rem;
  }

  .platform {
    min-height: 3.25rem;
    gap: 0.625rem;
  }

  .more {
    gap: 1.5rem;
    margin-top: 1rem;
    color: var(--color-text-muted);
    font-size: 0.875rem;
  }

  .more a {
    padding-block: 0.75rem;
  }

  .more a:hover,
  .more a:focus-visible {
    color: var(--color-text);
    text-decoration: underline;
    text-underline-offset: 0.25em;
  }

  @media (max-width: 48rem) {
    .platforms {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      max-width: 30rem;
      margin-inline: auto;
      gap: clamp(0.25rem, 2vw - 0.125rem, 0.625rem);
    }

    .platform {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.875rem 0;
      font-size: clamp(0.6875rem, 3.2vw, 0.875rem);
    }
  }

  .play-dialog {
    width: min(30rem, calc(100vw - 2 * var(--page-gutter)));
    margin: auto;
    padding: var(--tile-pad);
    border: 1px solid var(--tile-line);
    border-radius: var(--radius-tile);
    color: var(--color-text);
    background: var(--tile-bg);
    font-size: 0.9375rem;
    line-height: 1.6;
    text-align: start;
  }

  .play-dialog::backdrop {
    background: rgb(0 0 0 / 0.7);
  }

  .play-dialog h3 {
    margin: 0.75rem 0 0.75rem;
    font-family: var(--font-display);
    font-size: var(--type-tile);
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .play-dialog p,
  .play-dialog li {
    color: var(--color-text-muted);
    text-wrap: pretty;
  }

  .play-dialog ol {
    display: grid;
    gap: 0.4rem;
    margin: 0.75rem 0 1.5rem;
    padding-left: 1.25rem;
    list-style: decimal;
  }

  .play-dialog .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  @media print {
    #download,
    .platform {
      color: inherit;
      background: none;
    }
  }
</style>
