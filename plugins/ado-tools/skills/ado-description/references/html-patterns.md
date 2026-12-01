# HTML patterns for a work item description

Keep to plain tags. Anything fancier may be stripped or shown oddly.

Heading and paragraph:
```
<h3>Approach</h3>
<p>One or two sentences on what this is and why.</p>
```

Numbered steps:
```
<ol>
  <li>First step.</li>
  <li>Second step, with <code>a command or field name</code>.</li>
</ol>
```

Bulleted list, bold, link:
```
<ul>
  <li><b>Done when:</b> the check that proves it.</li>
  <li>See <a href="https://example.com/spec">the specification</a>.</li>
</ul>
```

Rules: escape a literal `<` or `&` as `&lt;` and `&amp;`. Close every tag. Do not use Markdown symbols (`#`, `**`, backticks, `-` lists) in this field.
