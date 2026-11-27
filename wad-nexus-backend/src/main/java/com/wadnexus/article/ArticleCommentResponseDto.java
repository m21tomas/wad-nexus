package com.wadnexus.article;

import java.time.LocalDateTime;

public class ArticleCommentResponseDto {
	private Long id;
    private String content;
    private LocalDateTime createdAt;
    private String username; // Tik autoriaus vardas lankytojams

    public ArticleCommentResponseDto(ArticleComment comment) {
        this.id = comment.getId();
        this.content = comment.getContent();
        this.createdAt = comment.getCreatedAt();
        this.username = comment.getUser().getUsername();
    }

	public Long getId() {
		return id;
	}

	public String getContent() {
		return content;
	}

	public LocalDateTime getCreatedAt() {
		return createdAt;
	}

	public String getUsername() {
		return username;
	}
    
}
