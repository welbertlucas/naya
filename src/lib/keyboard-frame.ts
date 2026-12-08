/**
 * Área que sobra acima do teclado do celular, ou null quando não há teclado.
 * O iPhone não encolhe a tela ao abrir o teclado: só a "janela visível" (visualViewport) diminui.
 * Com a tela ampliada pelos dedos (scale > 1) não mexe, senão o zoom manual pareceria teclado.
 */
export function keyboardFrame(view: { height: number; offsetTop: number; scale: number }, layoutHeight: number): { top: number; height: number } | null {
  if (Math.abs(view.scale - 1) > 0.05) return null;
  // Menos de 150px de diferença é barra do navegador aparecendo ou sumindo, não teclado.
  if (layoutHeight - view.height < 150) return null;
  return { top: Math.max(0, Math.round(view.offsetTop)), height: Math.round(view.height) };
}
