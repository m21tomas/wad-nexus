package com.wadnexus.article;

import java.util.List;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;

import com.wadnexus.file.RetroFile;
import com.wadnexus.file.RetroFileRepository;

@Service
public class ArticleService {
	private final ArticleRepository articleRepository;
    private final RetroFileRepository retroFileRepository;

    public ArticleService(ArticleRepository articleRepository, RetroFileRepository retroFileRepository) {
        this.articleRepository = articleRepository;
        this.retroFileRepository = retroFileRepository;
    }

    public ArticleResponseDto createArticle(ArticleRequestDto dto) {
        Article article = new Article(dto.getTitle(), dto.getContent(), dto.getType());

        // If a file ID is passed (e.g. WAD map) then associating it with the article
        if (dto.getRetroFileId() != null) {
            RetroFile retroFile = retroFileRepository.findById(dto.getRetroFileId())
                    .orElseThrow(() -> new RuntimeException("Realted file by id is not found!"));
            article.setRetroFile(retroFile);
        }

        Article savedArticle = articleRepository.save(article);
        return new ArticleResponseDto(savedArticle);
    }

    // Retrieving articles by type (NEWS, WIKI, WAD_REVIEW)
    public List<ArticleResponseDto> getArticlesByType(ArticleType type) {
        return articleRepository.findByType(type)
                .stream()
                .map(ArticleResponseDto::new)
                .collect(Collectors.toList());
    }
}
