// Notes remain plain text on disk. Disable navigation and resource loading,
// including file URLs, in both chat bubbles and floating notes.
const renderNote = (() => {
  const parser = window
    .markdownit?.({ html: false, linkify: false, breaks: true })
    .disable(["link", "autolink", "image", "reference"]);
  return (element, source) => {
    element.textContent = source;
    if (!parser) return;
    try {
      const html = parser.render(source);
      // Keep ordinary notes verbatim, including repeated empty lines and spaces.
      if (
        !/<(?:h[1-6]|strong|em|s|ul|ol|pre|code|blockquote|hr|table)\b/.test(
          html,
        )
      )
        return;
      element.innerHTML = html;
      element.classList.add("markdown");
    } catch {
      element.textContent = source;
    }
  };
})();
