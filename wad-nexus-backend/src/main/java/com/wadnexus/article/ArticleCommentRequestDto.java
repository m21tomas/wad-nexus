package com.wadnexus.article;

public class ArticleCommentRequestDto {
	private String content;
    private Long articleId;
    private Long userId;

    public ArticleCommentRequestDto() {}

	public String getContent() {
		return content;
	}

	public void setContent(String content) {
		this.content = content;
	}

	public Long getArticleId() {
		return articleId;
	}

	public void setArticleId(Long articleId) {
		this.articleId = articleId;
	}

	public Long getUserId() {
		return userId;
	}

	public void setUserId(Long userId) {
		this.userId = userId;
	}
    
}
