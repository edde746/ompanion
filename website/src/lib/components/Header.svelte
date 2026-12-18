<script lang="ts">
  import { REPO_URL } from '$lib/content/downloads';
  import Logo from './Logo.svelte';
</script>

<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="/">
      <Logo size={24} />
      <span>ompanion</span>
    </a>
    <nav aria-label="Main">
      <a class="wide-only" href="#features">Features</a>
      <a href="#download">Download</a>
      <a class="wide-only" href="/privacy">Privacy</a>
      <a class="source" href={REPO_URL} target="_blank" rel="noopener noreferrer">
        GitHub
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 12 12 4M4 4h8v8" fill="none" stroke="currentColor" stroke-width="1.5" />
        </svg>
      </a>
    </nav>
  </div>
</header>

<style>
  .site-header {
    position: sticky;
    z-index: 10;
    top: 0;
    border-bottom: 1px solid var(--tile-line);
    background: rgb(3 6 8 / 0.9);
    backdrop-filter: blur(12px);
  }

  .header-inner {
    display: flex;
    width: min(100%, var(--page-width));
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    margin-inline: auto;
    padding: 0.75rem var(--page-gutter);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    font-family: var(--font-display);
    font-size: 1.375rem;
    font-weight: 700;
    letter-spacing: -0.05em;
  }

  nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: clamp(1rem, 2.5vw, 2.25rem);
    font-size: 0.9375rem;
    font-weight: 500;
  }

  nav a {
    display: flex;
    min-height: 44px;
    align-items: center;
    gap: 0.375rem;
    color: #c3caca;
    transition: color var(--motion-fast) var(--ease-standard);
  }

  .source::before {
    content: '';
    height: 1.125rem;
    width: 1px;
    margin-right: calc(clamp(1rem, 2.5vw, 2.25rem) - 0.375rem);
    background: var(--color-surface-highest);
  }

  nav a:hover,
  nav a:focus-visible {
    color: var(--color-lime);
  }

  /* Phones keep one row: the features follow the hero, and the policy is in the footer. */
  @media (max-width: 35rem) {
    .brand {
      font-size: 1.125rem;
    }

    nav {
      font-size: 0.8125rem;
      gap: 0.75rem;
    }

    .source::before,
    .wide-only {
      display: none;
    }
  }
</style>
