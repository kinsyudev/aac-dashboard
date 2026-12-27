/** SQL LIKE semantics: % is any run of characters, _ is one character. */
export function likePatternToRegExp(pattern: string) {
  const source = [...pattern]
    .map((char) => {
      if (char === "%") return ".*";
      if (char === "_") return ".";
      return char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${source}$`, "s");
}
