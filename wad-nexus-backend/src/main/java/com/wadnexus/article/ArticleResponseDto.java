package com.wadnexus.article;

import java.time.LocalDateTime;

public class ArticleResponseDto {
	private Long id;
    private String title;
    private String content;
    private ArticleType type;
    private LocalDateTime createdAt;
    private Long retroFileId; // Returning only file id and not the whole object
    
    public ArticleResponseDto(Article article) {
        this.id = article.getId();
        this.title = article.getTitle();
        this.content = article.getContent();
        this.type = article.getType();
        this.createdAt = article.getCreatedAt();
        if (article.getRetroFile() != null) {
            this.retroFileId = article.getRetroFile().getId();
        }
    }

	public Long getId() {
		return id;
	}

	public String getTitle() {
		return title;
	}

	public String getContent() {
		return content;
	}

	public ArticleType getType() {
		return type;
	}

	public LocalDateTime getCreatedAt() {
		return createdAt;
	}

	public Long getRetroFileId() {
		return retroFileId;
	}
    
}
