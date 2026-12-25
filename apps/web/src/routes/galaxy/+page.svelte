<script lang="ts">
  import { useClientConfig } from '$lib/query/config'

  const configQuery = useClientConfig()
  const ctfName = $derived(configQuery.data?.ctfName)
</script>

<svelte:head>
  {#if ctfName}
    <title>Galaxy Scoreboard | {ctfName}</title>
  {:else}
    <title>Galaxy Scoreboard</title>
  {/if}
</svelte:head>

<galaxy-shell>
  <iframe
    src="/galaxy.html?v=2"
    title="3D Galaxy Scoreboard"
    allow="autoplay; fullscreen"
    allowfullscreen
  ></iframe>
</galaxy-shell>

<style>
  galaxy-shell {
    position: relative;
    display: flex;
    flex: 1;
    inline-size: 100%;
    min-block-size: calc(100dvh - var(--header-height));
    background: #02040b;
  }

  iframe {
    border: 0;
    inline-size: 100%;
    block-size: calc(100dvh - var(--header-height));
    display: block;
  }
</style>
