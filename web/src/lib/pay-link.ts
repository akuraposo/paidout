/** The address the client opens to pay. Only call this in the browser. */
export function payLink(id: string) {
  return `${window.location.origin}/pay/${id}`;
}

/** Copies the pay link. Resolves to false when the browser does not allow it. */
export async function copyPayLink(id: string) {
  try {
    await navigator.clipboard.writeText(payLink(id));
    return true;
  } catch {
    return false;
  }
}
