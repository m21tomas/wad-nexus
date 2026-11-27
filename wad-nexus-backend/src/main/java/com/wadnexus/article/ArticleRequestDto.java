package com.wadnexus.article;

public class ArticleRequestDto {
	private String title;
    private String content;
    private ArticleType type;
    private Long retroFileId; // Chosen field, if it's WAD_REVIEW

    public ArticleRequestDto() {}

	public String getTitle() {
		return title;
	}

	public void setTitle(String title) {
		this.title = title;
	}

	public String getContent() {
		return content;
	}

	public void setContent(String content) {
		this.content = content;
	}

	public ArticleType getType() {
		return type;
	}

	public void setType(ArticleType type) {
		this.type = type;
	}

	public Long getRetroFileId() {
		return retroFileId;
	}

	public void setRetroFileId(Long retroFileId) {
		this.retroFileId = retroFileId;
	}
    
}
