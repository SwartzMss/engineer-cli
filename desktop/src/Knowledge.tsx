import { useEffect, useState } from "react";
import { PlusIcon } from "./ChatHistory";
import { deleteKnowledgeDoc, saveKnowledgeDoc, type KnowledgeDoc } from "./agentsStore";

const CATEGORIES = ["规范", "SOP", "架构", "模板", "笔记"] as const;

function formatDate(seconds: number) {
  return new Date(seconds * 1000).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function CloseIcon() {
  return <svg className="close-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>;
}

export function Knowledge({
  docs,
  contextOpen,
  onDocsChanged,
  onChatWithDoc,
}: {
  docs: KnowledgeDoc[];
  contextOpen: boolean;
  onDocsChanged: () => Promise<void>;
  onChatWithDoc: (doc: KnowledgeDoc) => void;
}) {
  const [selectedDocId, setSelectedDocId] = useState<string | "new" | null>(null);
  const [docSearch, setDocSearch] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftCategory, setDraftCategory] = useState<string>("规范");
  const [draftContent, setDraftContent] = useState("");
  const [deletingDoc, setDeletingDoc] = useState<KnowledgeDoc | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (selectedDocId === "new") return;
    if (!selectedDocId && docs.length > 0) {
      selectDoc(docs[0]);
    } else if (selectedDocId && !docs.some(d => d.id === selectedDocId)) {
      if (docs.length > 0) selectDoc(docs[0]);
      else setSelectedDocId(null);
    }
  }, [docs, selectedDocId]);

  function selectDoc(doc: KnowledgeDoc) {
    setSelectedDocId(doc.id);
    setDraftTitle(doc.title);
    setDraftCategory(doc.category || "规范");
    setDraftContent(doc.content);
    setError("");
    setNotice("");
  }

  function startNewDoc() {
    setSelectedDocId("new");
    setDraftTitle("");
    setDraftCategory("规范");
    setDraftContent("");
    setError("");
    setNotice("");
  }

  async function submitDoc() {
    if (!draftTitle.trim() || !draftContent.trim() || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveKnowledgeDoc({
        id: selectedDocId && selectedDocId !== "new" ? selectedDocId : undefined,
        title: draftTitle.trim(),
        category: draftCategory,
        content: draftContent.trim(),
      });
      await onDocsChanged();
      selectDoc(saved);
      setNotice("知识文档已保存");
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  async function confirmDeleteDoc() {
    if (!deletingDoc || saving) return;
    setSaving(true);
    setError("");
    try {
      await deleteKnowledgeDoc(deletingDoc.id);
      setDeletingDoc(null);
      setSelectedDocId(null);
      await onDocsChanged();
      setNotice("已删除知识文档");
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }

  const filteredDocs = docs.filter(d => {
    const q = docSearch.trim().toLowerCase();
    return !q || d.title.toLowerCase().includes(q) || d.content.toLowerCase().includes(q) || d.category.toLowerCase().includes(q);
  });
  const activeDoc = selectedDocId && selectedDocId !== "new" ? docs.find(d => d.id === selectedDocId) ?? null : null;

  return <div className="mc-view">
    <div className={"mc-split" + (contextOpen ? "" : " sidebar-hidden")}>
      {contextOpen && <div className="mc-list-pane">
        <div className="mc-pane-head">
          <h1>知识库</h1>
          <div className="mc-pane-head-actions">
            <button type="button" className="mc-icon-btn" title="新建文档" aria-label="新建文档" onClick={startNewDoc}>
              <PlusIcon />
            </button>
          </div>
        </div>
        <div className="mc-list-tools">
          <input className="mc-search" type="search" placeholder="搜索文档…" value={docSearch} onChange={e => setDocSearch(e.target.value)} />
        </div>
        <div className="mc-list-scroll">
          {selectedDocId === "new" && <button type="button" className="mc-row is-active">
            <div className="mc-row-top">
              <span className="mc-row-title">{draftTitle.trim() || "未命名文档"}</span>
              <span className="mc-pill info">草稿</span>
            </div>
            <span className="mc-row-sub">{draftCategory}</span>
          </button>}
          {filteredDocs.map(doc => <button
            type="button"
            key={doc.id}
            className={"mc-row" + (selectedDocId === doc.id ? " is-active" : "")}
            onClick={() => selectDoc(doc)}>
            <div className="mc-row-top">
              <span className="mc-row-title">{doc.title}</span>
              <span className="mc-row-meta">{formatDate(doc.updated)}</span>
            </div>
            <span className="mc-row-sub">{doc.category} · {doc.content.replace(/\s+/g, " ").slice(0, 42)}</span>
          </button>)}
          {!filteredDocs.length && selectedDocId !== "new" && <div className="mc-empty">
            <p>暂无知识文档</p>
            <button type="button" className="mc-btn-primary" onClick={startNewDoc}>新建文档</button>
          </div>}
        </div>
      </div>}

      <div className="mc-canvas">
        <div className="mc-topbar">
          <div className="mc-topbar-left">
            <h2>{selectedDocId === "new" ? "新建知识文档" : activeDoc?.title || "知识库"}</h2>
          </div>
          <div className="mc-topbar-right">
            {activeDoc && <>
              <button type="button" className="mc-btn-secondary" onClick={() => onChatWithDoc(activeDoc)}>带此文档去对话</button>
              <button type="button" className="mc-btn-ghost danger" onClick={() => setDeletingDoc(activeDoc)}>删除</button>
            </>}
            {!selectedDocId && <button type="button" className="mc-btn-primary" onClick={startNewDoc}>新建文档</button>}
          </div>
        </div>

        {error && <div className="mc-banner error" role="alert">{error}</div>}
        {notice && <div className="mc-banner info" role="status">{notice}</div>}

        <div className="mc-detail-pane">
          {selectedDocId ? <div className="mc-detail-inner">
            <form className="mc-form" onSubmit={e => { e.preventDefault(); void submitDoc(); }}>
              <div className="mc-form-row">
                <label className="mc-field">
                  <span>文档标题</span>
                  <input required maxLength={80} placeholder="例如：代码评审清单 / 发版 SOP" value={draftTitle} onChange={e => setDraftTitle(e.target.value)} />
                </label>
                <label className="mc-field">
                  <span>分类</span>
                  <select value={draftCategory} onChange={e => setDraftCategory(e.target.value)}>
                    {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
              </div>
              <label className="mc-field">
                <span>正文（支持 Markdown，可在「团队」中挂载给任意智能体）</span>
                <textarea
                  rows={15}
                  required
                  maxLength={20000}
                  className="mono"
                  placeholder="沉淀规范、SOP、架构说明或常用模板…"
                  value={draftContent}
                  onChange={e => setDraftContent(e.target.value)}
                />
              </label>
              <div className="mc-detail-actions" style={{ justifyContent: "flex-end" }}>
                <button type="submit" className="mc-btn-primary" disabled={saving || !draftTitle.trim() || !draftContent.trim()}>
                  {saving ? "保存中…" : "保存文档"}
                </button>
              </div>
            </form>
          </div> : <div className="mc-empty">
            <p>把规范、SOP 和背景资料保存在本地知识库，随时挂载给团队里的任意智能体</p>
            <button type="button" className="mc-btn-primary" onClick={startNewDoc}>新建第一篇文档</button>
          </div>}
        </div>
      </div>
    </div>

    {deletingDoc && <div className="confirm-backdrop" onClick={() => !saving && setDeletingDoc(null)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="del-doc-title" onClick={e => e.stopPropagation()}>
        <div className="confirm-head">
          <h2 id="del-doc-title">要删除这篇知识文档吗？</h2>
          <button type="button" className="confirm-close" disabled={saving} aria-label="关闭" onClick={() => setDeletingDoc(null)}><CloseIcon /></button>
        </div>
        <p className="confirm-desc">{`将永久删除「${deletingDoc.title}」，已关联该文档的智能体将不再引用它。`}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" disabled={saving} onClick={() => setDeletingDoc(null)}>取消</button>
          <button type="button" className="confirm-delete" disabled={saving} onClick={() => void confirmDeleteDoc()}>删除</button>
        </div>
      </div>
    </div>}
  </div>;
}
