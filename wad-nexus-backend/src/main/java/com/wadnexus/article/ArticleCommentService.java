package com.wadnexus.article;

import java.util.List;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;

import com.wadnexus.user.User;
import com.wadnexus.user.UserRepository;

import jakarta.servlet.http.HttpServletRequest;

@Service
public class ArticleCommentService {
	
	private final ArticleCommentRepository commentRepository;
    private final UserRepository userRepository;
    private final ArticleRepository articleRepository;

    public ArticleCommentService(ArticleCommentRepository commentRepository, 
    							 UserRepository userRepository, 
    		                     ArticleRepository articleRepository) {
        this.commentRepository = commentRepository;
        this.userRepository = userRepository;
        this.articleRepository = articleRepository;
    }

    public ArticleCommentResponseDto createComment(ArticleCommentRequestDto dto, HttpServletRequest request) {
        User user = userRepository.findById(dto.getUserId())
                .orElseThrow(() -> new RuntimeException("User is not found!"));
        
        Article article = articleRepository.findById(dto.getArticleId())
                .orElseThrow(() -> new RuntimeException("Article is not found!"));

        String ipAddress = getClientIp(request);

        ArticleComment comment = new ArticleComment(dto.getContent(), user, ipAddress);
        
        comment.setArticle(article);
        
        ArticleComment savedComment = commentRepository.save(comment);
        return new ArticleCommentResponseDto(savedComment);
    }

    public List<ArticleCommentResponseDto> getCommentsByUserId(Long userId) {
        return commentRepository.findByUserId(userId)
                .stream()
                .map(ArticleCommentResponseDto::new)
                .collect(Collectors.toList());
    }
    
 // Pakeičiame šį metodą, kad trauktų komentarus būtent tam tikram straipsniui (naršymui saite)!
    public List<ArticleCommentResponseDto> getCommentsByArticleId(Long articleId) {
        // Tam reikės ArticleCommentRepository pridėti findByArticleId metodą, 
        // bet kol kas paliekame esamą struktūrą arba pakeisime pagal poreikį.
        return commentRepository.findAll().stream()
                .filter(c -> c.getArticle().getId().equals(articleId))
                .map(ArticleCommentResponseDto::new)
                .collect(Collectors.toList());
    }

    private String getClientIp(HttpServletRequest request) {
        String ip = request.getHeader("CF-Connecting-IP");
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getHeader("X-Forwarded-For");
        }
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getRemoteAddr();
        }
        return ip;
    }
}
