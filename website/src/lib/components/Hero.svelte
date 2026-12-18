<script lang="ts">
  import desktop from '$lib/assets/desktop.webp';
  import desktop2x from '$lib/assets/desktop@2x.webp';
  import phone from '$lib/assets/phone.webp';
  import phone2x from '$lib/assets/phone@2x.webp';
  import phone3x from '$lib/assets/phone@3x.webp';
  import landscape from '$lib/assets/night-watch.webp';
  import { REPO_URL } from '$lib/content/downloads';

  const phoneSources = `${phone} 1x, ${phone2x} 2x, ${phone3x} 3x`;
</script>

<section class="hero" aria-labelledby="hero-title">
  <div class="copy">
    <h1 id="hero-title" class="display">
      Your coding agent,<br />
      <span class="accent">on your machines.</span>
    </h1>
    <p class="subline">
      Control oh-my-pi (omp) over SSH from your desktop, phone, or tablet. No account or daemon required.
    </p>
    <div class="actions">
      <a class="bar bar-primary" href="#download">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
        </svg>
        Download
      </a>
      <a class="bar bar-secondary" href={REPO_URL} target="_blank" rel="noopener noreferrer">
        <svg width="19" height="19" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.49c-2.23.49-2.7-1.07-2.7-1.07
            -.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.67
            .07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.88.31-1.59.82-2.15-.08-.2-.35-1.02.08-2.12
            0 0 .67-.22 2.2.82A7.6 7.6 0 0 1 8 3.75c.68 0 1.36.09 2 .27 1.52-1.04 2.19-.82 2.19-.82
            .43 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.74-3.65 3.94.29.25.54.73.54 1.48
            v2.32c0 .21.15.46.55.38A8 8 0 0 0 8 0Z" />
        </svg>
        View on GitHub
      </a>
    </div>
  </div>

  <div class="scene" aria-hidden="true">
    <img src={landscape} width="800" height="360" alt="" />
  </div>
  <figure>
    <picture>
      <source media="(max-width: 39.99rem)" srcset={phoneSources} width="320" height="684" />
      <img src={desktop} srcset={`${desktop2x} 2x`} width="1004" height="662" fetchpriority="high"
        alt="ompanion showing passing tests and the code changes that rate-limit uploads." />
    </picture>
    <img class="phone" src={phone} srcset={phoneSources} width="320" height="684" alt="The same session on a phone." />
  </figure>
</section>

<style>
  .hero {
    overflow: clip;
    padding-top: clamp(3rem, 5.2vw, 5.75rem);
    text-align: center;
  }

  .copy {
    position: relative;
    z-index: 1;
    padding-inline: var(--page-gutter);
  }

  h1 {
    font-size: var(--type-display);
    line-height: 1.04;
  }

  .subline {
    max-width: 49ch;
    margin: 1.4rem auto 0;
    color: #b7c1bf;
    font-size: clamp(1rem, 0.875rem + 0.45vw, 1.25rem);
    line-height: 1.55;
    text-wrap: balance;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.875rem;
    margin-top: 2rem;
  }

  .actions .bar {
    min-height: 3.125rem;
    font-size: 1rem;
  }

  /* The valley stays level with the top of the desktop, independent of how the copy wraps. */
  .scene {
    position: relative;
    max-width: 120rem;
    margin: clamp(5rem, 6vw, 7rem) auto 0;
  }

  .scene img {
    position: absolute;
    width: 100%;
    translate: 0 -66%;
    image-rendering: pixelated;
  }

  figure {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    width: min(84%, 68rem);
    margin-inline: auto;
  }

  picture {
    grid-area: 1 / 1;
    width: 92.3%;
  }

  picture img {
    width: 100%;
  }

  .phone {
    grid-area: 1 / 1;
    justify-self: end;
    margin-top: 11%;
    width: 24%;
  }

  @media (min-width: 120rem) {
    .scene img {
      mask-image: linear-gradient(90deg, transparent, black 8% 92%, transparent);
    }
  }

  @media (min-width: 62rem) and (max-height: 51rem) {
    .hero {
      padding-top: 2.75rem;
    }

    h1 {
      font-size: 4.5rem;
    }

    .actions {
      margin-top: 1.5rem;
    }

    .scene {
      margin-top: 3.75rem;
    }
  }

  @media (max-width: 39.99rem) {
    .actions {
      gap: 0.625rem;
      margin-top: 1.5rem;
    }

    .actions .bar {
      min-height: 2.875rem;
      padding-inline: clamp(0.625rem, 3.5vw, 1.25rem);
      font-size: 0.875rem;
    }

    .scene {
      margin-top: 22vw;
    }

    figure {
      width: min(76%, 20rem);
    }

    picture {
      width: 100%;
    }

    .phone {
      display: none;
    }
  }

  @media print {
    .scene {
      display: none;
    }
  }
</style>
