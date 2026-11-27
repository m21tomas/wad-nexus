package com.wadnexus.file;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import com.wadnexus.user.User;
import com.wadnexus.user.UserRepository;

@Service
public class RetroFileService {
	private final RetroFileRepository retroFileRepository;
    private final UserRepository userRepository;
    
    private final Path rootLocation = Paths.get("uploads");

    public RetroFileService(RetroFileRepository retroFileRepository, UserRepository userRepository) {
        this.retroFileRepository = retroFileRepository;
        this.userRepository = userRepository;
        try {
            Files.createDirectories(rootLocation);
        } catch (IOException e) {
            throw new RuntimeException("Failed to initialize main upload directory!", e);
        }
    }

    public RetroFileResponseDto uploadFile(RetroFileRequestDto dto) {
        User uploader = userRepository.findById(dto.getUploaderId())
                .orElseThrow(() -> new RuntimeException("User by the provided id is not found."));

        Path userFolder = this.rootLocation.resolve(uploader.getUsername());
        try {
            Files.createDirectories(userFolder);
        } catch (IOException e) {
            throw new RuntimeException("Failed to create directory for user: " + uploader.getUsername(), e);
        }
        
        MultipartFile mainFile = dto.getFile();
        if (mainFile == null || mainFile.isEmpty()) {
            throw new RuntimeException("A file is required!");
        }
        
        String mainFileName = UUID.randomUUID().toString() + "_" + mainFile.getOriginalFilename();
        Path mainFilePath = userFolder.resolve(mainFileName);
        
        try {
            Files.copy(mainFile.getInputStream(), mainFilePath, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            throw new RuntimeException("Error saving host file to disk: " + mainFile.getOriginalFilename(), e);
        }
        
        String finalFileUrl = "/uploads/" + uploader.getUsername() + "/" + mainFileName;
        
        RetroFile retroFile = new RetroFile(
                dto.getTitle(), 
                dto.getFileType().toUpperCase(), 
                finalFileUrl, 
                uploader
        );
        
        retroFile.setAuthor(dto.getAuthor());
        retroFile.setDescription(dto.getDescription());
        
        // Saving screenshots if they were transmitted
        if (dto.getScreenshotFiles() != null && !dto.getScreenshotFiles().isEmpty()) {
            for (MultipartFile screenshotFile : dto.getScreenshotFiles()) {
                if (!screenshotFile.isEmpty()) {
                    String screenshotName = UUID.randomUUID().toString() + "_" + screenshotFile.getOriginalFilename();
                    Path screenshotPath = userFolder.resolve(screenshotName);

                    try {
                        Files.copy(screenshotFile.getInputStream(), screenshotPath, StandardCopyOption.REPLACE_EXISTING);
                        
                        // Generating a local URL for an image
                        String screenshotUrl = "/uploads/" + uploader.getUsername() + "/" + screenshotName;
                        retroFile.addScreenshotUrl(screenshotUrl);
                    } catch (IOException e) {
                        throw new RuntimeException("Error saving an image to disk: " + screenshotFile.getOriginalFilename(), e);
                    }
                }
            }
        }

        RetroFile savedFile = retroFileRepository.save(retroFile);
        return new RetroFileResponseDto(savedFile);
    }

    public List<RetroFileResponseDto> getFilesByType(String fileType) {
        return retroFileRepository.findByFileType(fileType.toUpperCase())
                .stream()
                .map(retroFile -> new RetroFileResponseDto(retroFile))
                .collect(Collectors.toList());
    }
}
