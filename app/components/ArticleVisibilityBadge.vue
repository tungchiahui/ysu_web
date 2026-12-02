<template>
  <span class="article-visibility-label">
    <span class="article-visibility-lock" aria-hidden="true" />
    需口令
  </span>
</template>

<style scoped>
.article-visibility-label {
  --visibility-accent: var(--editorial-accent, var(--cyan));
  display: inline-flex;
  width: max-content;
  align-items: center;
  gap: .45em;
  padding: .22em .58em;
  border: 1px solid color-mix(in srgb, var(--visibility-accent) 48%, var(--surface));
  border-radius: 5px;
  background: color-mix(in srgb, var(--visibility-accent) 12%, var(--surface));
  color: var(--editorial-hover, var(--ink));
  font-size: .8125rem;
  font-weight: 650;
  line-height: 1.4;
  white-space: nowrap;
}

.article-visibility-lock {
  position: relative;
  box-sizing: border-box;
  width: .8em;
  height: .58em;
  margin-top: .28em;
  border: 1.5px solid currentColor;
  border-radius: 2px;
}

.article-visibility-lock::before {
  position: absolute;
  bottom: 100%;
  left: 50%;
  box-sizing: border-box;
  width: .48em;
  height: .38em;
  border: 1.5px solid currentColor;
  border-bottom: 0;
  border-radius: 5px 5px 0 0;
  transform: translateX(-50%);
  content: "";
}
</style>
