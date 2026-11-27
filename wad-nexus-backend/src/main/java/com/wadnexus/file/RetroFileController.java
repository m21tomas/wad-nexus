package com.wadnexus.file;

import java.util.List;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/files")
public class RetroFileController {
	
	private final RetroFileService retroFileService;

    public RetroFileController(RetroFileService retroFileRepository) {
        this.retroFileService = retroFileRepository;
    }
    
    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> uploadRetroFile(@ModelAttribute RetroFileRequestDto dto) {
        try {
        	RetroFileResponseDto response = retroFileService.uploadFile(dto);        
            return ResponseEntity.ok(response);
        } catch (RuntimeException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        }
    }

    @GetMapping
    public ResponseEntity<List<RetroFileResponseDto>> getFilesByType(@RequestParam String type) {
        return ResponseEntity.ok(retroFileService.getFilesByType(type));
    }
}
