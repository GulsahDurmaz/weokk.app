// "Download my data": hands a file to the person. On the iPhone that is the share sheet
// ("Save to Files"), because an installed web app cannot download; elsewhere a download.

/** Saves `data` as a JSON file called `name`. */
export async function saveJson(name: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data, null, 2);
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      // Closing the share sheet is not a failure; anything else falls back to a download.
      if (error instanceof Error && error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
