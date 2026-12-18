/* One pagination policy for the PDF renderer and the browser print preview.
 * A page break is not a new handover. Preserve company groups and references. */
function handoverPages(groups, template, showOwnerCol) {
  return groups.flatMap((group, groupIndex) => {
    const assets = group.filter(item => item.kind !== 'line');
    const lines = group.filter(item => item.kind === 'line');
    const ordered = [...assets, ...lines];
    const mixed = assets.length && lines.length;
    const tagColumn = assets.length > 5 && !template.colMac && !showOwnerCol
      && assets.some(item => item.assetTag);
    // Reserve room for both signers on every page and the return block on the last.
    const studio = template.design?.startsWith('a4-');
    const capacity = studio
      ? (template.colMac || showOwnerCol || mixed ? 8 : 10)
      : (tagColumn ? 14 : 12) - (mixed ? 2 : 0);
    const reserve = template.showReturnSection ? 4 : 0;
    const count = Math.max(1, Math.ceil((ordered.length + reserve) / capacity));
    let start = 0;
    return Array.from({ length: count }, (_, index) => {
      const last = index === count - 1;
      const end = last ? ordered.length
        : Math.ceil((ordered.length + reserve) * (index + 1) / count);
      const page = {
        groupIndex, last, tagColumn, items: ordered.slice(start, end),
        itemTotal: ordered.length, itemOffset: start,
        assetOffset: Math.min(start, assets.length), assetTotal: assets.length,
        lineOffset: Math.max(0, start - assets.length), lineTotal: lines.length,
      };
      start = end;
      return page;
    });
  });
}

if (typeof module !== 'undefined') module.exports = { handoverPages };
