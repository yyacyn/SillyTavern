<script lang="ts">
  let status = $state('Connecting to SillierTavern server...');

  $effect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        status = `Online · ${d.counts?.characters ?? 0} characters · ${d.counts?.chats ?? 0} chats · ${d.counts?.lorebooks ?? 0} lorebooks`;
      })
      .catch(() => {
        status = 'Server offline';
      });
  });
</script>

<main class="min-h-screen flex items-center justify-center bg-bg text-text p-6">
  <div class="max-w-md w-full rounded-xl bg-card border border-hairline p-6 space-y-2">
    <div class="flex items-center gap-2">
      <span class="w-2 h-2 rounded-xs bg-accent"></span>
      <h1 class="text-base font-semibold">SillierTavern</h1>
    </div>
    <p class="text-sm text-text-sec">Phase 1 foundation ready. Phase 2 will mount the full Chat + Stage UI here.</p>
    <p class="text-xs font-mono text-text-muted pt-2">{status}</p>
  </div>
</main>
