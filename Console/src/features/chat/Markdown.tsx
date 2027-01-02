import { Fragment, useMemo, type ReactNode } from "react";
import type { Nodes, Parent, Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

const isWebAddress = (url: string) => /^https?:\/\//i.test(url);

function Out({ url, children }: { url: string; children: ReactNode }) {
  if (!isWebAddress(url)) return <>{children}</>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/**
 * An answer's Markdown as plain page elements. HTML in it stays text, only web addresses become links,
 * and a picture is a link, so showing an answer never loads anything from another site.
 */
export function Markdown({ text }: { text: string }) {
  return useMemo(() => <>{children(parser.parse(text) as Root)}</>, [text]);
}

const children = (parent: Parent) =>
  parent.children.map((node, index) => <Fragment key={index}>{draw(node)}</Fragment>);

function draw(node: Nodes): ReactNode {
  switch (node.type) {
    case "text":
    case "html":
      return node.value;
    case "paragraph":
      return <p>{children(node)}</p>;
    // The page and the conversation have the first two levels.
    case "heading":
      return <h3>{children(node)}</h3>;
    case "strong":
      return <strong>{children(node)}</strong>;
    case "emphasis":
      return <em>{children(node)}</em>;
    case "delete":
      return <del>{children(node)}</del>;
    case "inlineCode":
      return <code>{node.value}</code>;
    case "code":
      return (
        // Long lines scroll sideways, so the keyboard has to reach it.
        <pre tabIndex={0}>
          <code>{node.value}</code>
        </pre>
      );
    case "break":
      return <br />;
    case "thematicBreak":
      return <hr />;
    case "blockquote":
      return <blockquote>{children(node)}</blockquote>;
    case "list":
      return node.ordered ? <ol start={node.start ?? 1}>{children(node)}</ol> : <ul>{children(node)}</ul>;
    case "listItem": {
      const [only] = node.children;
      const box = typeof node.checked === "boolean" ? (node.checked ? "Done: " : "To do: ") : "";
      return (
        <li>
          {box}
          {node.children.length === 1 && only.type === "paragraph" ? children(only) : children(node)}
        </li>
      );
    }
    case "link":
      return <Out url={node.url}>{children(node)}</Out>;
    case "image":
      return <Out url={node.url}>{node.alt || node.url}</Out>;
    case "table": {
      const [head, ...rows] = node.children;
      return (
        <div className="chat-table" tabIndex={0} role="group" aria-label="Table">
          <table>
            <thead>
              <tr>
                {head.children.map((cell, index) => (
                  <th key={index} scope="col">
                    {children(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {row.children.map((cell, column) => (
                    <td key={column}>{children(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "linkReference":
    case "footnoteReference":
      return "children" in node ? children(node) : null;
    default:
      return "children" in node ? children(node as Parent) : null;
  }
}
